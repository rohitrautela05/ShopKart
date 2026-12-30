const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const Order = require("../models/Order");
const Product = require("../models/Product");

async function staleAddress(page,buyer) {
    const before=await Order.countDocuments();
    const tab=await page.context().newPage();
    try {
        await tab.goto("/api/addresses/"+buyer.addresses[0]._id+"/edit");
        await tab.fill('[name="address[address]"]',"20 Garden Street");
        await tab.fill('[name="address[mobile_number]"]',"9876543210");
        await tab.click("#address-editor button");
        await tab.waitForURL("**/api/addresses");
        await tab.getByText("20 Garden Street",{exact:false}).first().waitFor();
    } finally {
        await tab.close();
    }
    await page.click("#place-order");
    await page.getByText(/saved address changed/).waitFor();
    assert.equal(await Order.countDocuments(),before);
    assert.ok((await page.textContent("#address-options")).includes("20 Garden Street"));
}

// Keep the same three signed-in contexts for one transaction across all roles.
async function returnJourney({buyer,seller,admin},orderId,item,output,check) {
    const before=await Product.findById(item.id);
    for (const [who,width] of [[seller,320],[buyer,375],[admin,430]]) {
        await who.setViewportSize({width,height:812});
    }
    const receipt="/api/payment/confirmation/"+orderId;
    const confirm="#action-confirm button[value=confirm]";
    for (const stage of ["Packed","Shipped","Delivered"]) {
        await seller.goto("/api/seller/orders?q="+orderId);
        const update=seller.locator("article form.work-filters");
        await update.locator("select").selectOption(stage);
        await update.locator("button").click();
        await seller.click(confirm);
        await seller.getByText("Order updated.").waitFor();
        await buyer.goto(receipt);
        assert.equal(await buyer.textContent('.milestones [aria-current="step"]'),stage);
        if (stage==="Shipped") assert.equal(await buyer.locator(".order-action").count(),0);
    }
    await buyer.locator(".order-action summary").click();
    await buyer.fill(".order-action textarea","The strap is too short.");
    await buyer.getByRole("button",{name:"Request return"}).click();
    await buyer.click(confirm);
    await buyer.getByRole("heading",{name:"Return requested"}).waitFor();
    await check(buyer,"requested",375);
    await admin.goto("/api/admin/orders/"+orderId);
    await admin.getByText("The strap is too short.",{exact:true}).waitFor();
    await admin.fill("[name=adminComment]","Return accepted for both bags.");
    await check(admin,"review-return",430);
    await admin.getByRole("button",{name:"Approve return"}).click();
    await admin.click("#confirm button[value=confirm]");
    await admin.getByText(/Return approved. Stock restored/).waitFor();
    const returned=await Order.findById(orderId);
    assert.equal(returned.paymentStatus,"Refunded");
    assert.equal(returned.returnStatus,"Return Approved");
    assert.ok(returned.refundTransactionId);
    assert.equal((await Product.findById(item.id)).stock,before.stock+2);
    await buyer.goto(receipt);
    await buyer.getByRole("heading",{name:"Return approved"}).waitFor();
    await buyer.getByText(/Return accepted for both bags/).waitFor();
    assert.equal(await buyer.locator(".order-action").count(),0);
    await check(buyer,"refunded",375);
    const [invoice]=await Promise.all([buyer.waitForEvent("download"),buyer.getByText("Invoice PDF",{exact:false}).click()]);
    assert.equal(invoice.suggestedFilename(),"ShopKart-"+orderId+".pdf");
    assert.equal((await fs.readFile(await invoice.path())).subarray(0,4).toString(),"%PDF");
    await invoice.delete();
    await buyer.locator(".receipt-summary").scrollIntoViewIfNeeded();
    await buyer.screenshot({path:output+"/refund-375.png"});
    await seller.goto("/api/seller/orders?status=Returns&q="+orderId);
    assert.equal(await seller.locator("article.order-card").count(),1);
    await seller.getByText("Return Approved").waitFor();
}
module.exports={staleAddress,returnJourney};
