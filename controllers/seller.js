const { Seller } = require("../models/User");
const Product = require("../models/Product");
const {summarize} = require("../services/salesLedger");
const { asyncWrapper } = require("../utility/wrapAsync.js");

const sellerAnalytics = require("../utility/sellerAnalytics");

// Show Seller's Products with Total Sold & Historical Revenue Calculation
module.exports.sellerProducts = asyncWrapper(async (req, res) => {
    const user = await Seller.findById(req.session.user._id).select("name approvalPending").lean();
    if (!user) {
        req.flash("error","Seller account not found.");
        return res.redirect("/api/products");
    }
    const archived = req.query.status === "archived";
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0,100) : "";
    const category = typeof req.query.category === "string" ? req.query.category.trim().slice(0,80) : "";
    const stock = req.query.stock;
    const filter = {owner:user._id, archivedAt:archived ? {$ne:null} : null};
    if (search) {
        const pattern = new RegExp(require("./product").escapeRegex(search),"i");
        filter.$or = [{title:pattern},{sku:pattern},{variantLabel:pattern}];
    }
    if (category) filter.category = category;
    if (stock === "low") filter.stock = {$gt:0,$lte:5};
    if (stock === "out") filter.stock = 0;
    if (stock === "in") filter.stock = {$gt:5};
    const [total, categories, stats, archivedCount] = await Promise.all([
        Product.countDocuments(filter), Product.distinct("category",{owner:user._id}),
        sellerAnalytics.getSellerInventoryStats(user._id), Product.countDocuments({owner:user._id,archivedAt:{$ne:null}})
    ]);
    const {page, pages, limit, url} = require("../utility/pagination")(req.query,total);
    let products = await Product.find(filter).select("title image sku variantLabel category price stock archivedAt archivedByAdmin discountPrice")
        .sort({createdAt:-1,_id:1}).skip((page-1)*limit).limit(limit).lean();
    if (archived) await require("../services/listings").markUnused(products);

    const productIds = products.map(p => p._id);

    const {products:byProduct} = await summarize(user._id,{productIds});
    products = products.map(product => {
        const row=byProduct.get(String(product._id));
        return { ...product, returnRate:row?.returnRate || 0, sold:row?.deliveredUnits || 0,
            revenue:row ? row.deliveredRevenue : 0 };
    });

    res.render("seller/product/products.ejs", {
        user, products, page, pages, url, stats, total, categories, archivedCount, search, category, stock, archived
    });
});

module.exports.sellerOrders = require("./shipments").list;

module.exports.renderSellerDashboard = asyncWrapper(async (req, res) => {
    const sellerId = req.session.user._id;
    const { range, startDate, endDate } = req.query;

    const dateRange = sellerAnalytics.getDateRangeBoundaries(range, startDate, endDate);

    const [sales,inventoryStats] = await Promise.all([
        sellerAnalytics.report(sellerId,dateRange),
        sellerAnalytics.getSellerInventoryStats(sellerId)
    ]);

    res.render("seller/dashboard.ejs", {
        ...sales, inventoryStats,
        dateRange,
        currUser: req.session.user
    });
});

module.exports.renderProductPerformancePage = asyncWrapper(async (req,res)=>{
    const {range,startDate,endDate,search,stockStatus,sort,limit,page}=req.query;
    const dateRange=sellerAnalytics.getDateRangeBoundaries(range,startDate,endDate);
    const options={
        sort:["revenue","units","stock_asc","stock_desc","price_asc","price_desc","newest"].includes(sort)?sort:"revenue",
        stockStatus:["out","low","healthy","archived"].includes(stockStatus)?stockStatus:"all",
        search:typeof search==="string" ? search.trim().slice(0,100) : "",
        ...Object.fromEntries(new URLSearchParams(dateRange.query)),
        limit:Math.min(50,Math.max(1,Number.parseInt(limit,10)||10)),page
    };
    const result=await sellerAnalytics.getSellerProductPerformance(req.session.user._id,dateRange,options);
    res.render("seller/productPerformance",{...result,dateRange,options});
});

module.exports.renderSellerSalesReport = asyncWrapper(async (req, res) => {
    const sellerId = req.session.user._id;
    const { range, startDate, endDate } = req.query;

    const dateRange = sellerAnalytics.getDateRangeBoundaries(range, startDate, endDate);

    const {kpis,topProducts}=await sellerAnalytics.report(sellerId,dateRange,10);

    if (req.query.format === "csv") {
        const rows=Object.entries(kpis).filter(([key])=>!["returnRequests","approvedReturns","rejectedReturns"].includes(key));
        const csv=["Metric,Value","fromIST,"+dateRange.from,"throughIST,"+dateRange.to,
            ...rows.map(([name,value])=>name+","+(value ?? "Unavailable"))].join("\r\n");
        return res.attachment("shopkart-sales.csv").type("text/csv").send(csv);
    }
    res.render("seller/salesReport.ejs", {
        kpis,
        topProducts,
        dateRange,
        currUser: req.session.user
    });
});
