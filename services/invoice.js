const PDFDocument = require("pdfkit");
const money = value => "INR " + Number(value || 0).toFixed(2);

module.exports = function invoice(order) {
    const doc = new PDFDocument({ size:"A4", margin:48 });
    doc.fontSize(22).fillColor("#1d4ed8").text("ShopKart");
    doc.fontSize(16).fillColor("#111827").text("Order invoice  /  Demo store");
    doc.moveDown().fontSize(10).text("Order " + order._id)
        .text(new Date(order.createdAt).toLocaleDateString("en-IN") + "   |   " + order.paymentStatus + "   |   " + order.orderStatus);
    const address = order.shippingAddress;
    doc.moveDown().text(address.name).text([address.address,address.city,address.state,address.zip_code].join(", "));
    doc.moveDown().font("Helvetica-Bold").text("Items").font("Helvetica");
    for (const item of order.items) {
        const title = item.title || item.product?.title || "Product unavailable";
        doc.moveDown(0.6).text(title).text(item.quantity + " x " + money(item.price) + "     " + money(item.quantity * item.price), {align:"right"});
    }
    doc.moveDown().text("Coupon discount    " + money(order.coupon?.discount), {align:"right"});
    doc.font("Helvetica-Bold").fontSize(14).text("Order total    " + money(order.totalAmount), {align:"right"});
    doc.moveDown().fontSize(9).text("For demonstration only. This document is not a tax invoice.");
    return doc;
};
