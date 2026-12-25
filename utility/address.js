const {isObjectIdOrHexString} = require("mongoose");

function normalize(raw, {requirePhone=false} = {}) {
    const input = raw || {};
    const fields = {}, errors = {};
    const text = value => typeof value === "string" ? value.trim() : "";
    for (const [name,label,max] of [["name","recipient’s name",100],["address","street address",300],["city","city",80],["state","state",80]]) {
        const value = text(input[name]);
        if (!value || value.length>max) errors[name] = "Enter the "+label+" (up to "+max+" characters).";
        fields[name] = value.slice(0,max);
    }
    const digits = n => typeof n === "number" ? String(n) : text(n);
    const zip = digits(input.zip_code);
    const phone = digits(input.mobile_number);
    if (!/^[1-9][0-9]{5}$/.test(zip)) errors.zip_code = "Enter a six-digit PIN that starts with 1–9.";
    if (input.country != null && text(input.country)!=="India") errors.country = "Delivery is available within India.";
    if ((requirePhone || phone || input.mobile_number != null && typeof input.mobile_number==="object") && !/^[1-9][0-9]{9}$/.test(phone)) {
        errors.mobile_number = "Enter a ten-digit mobile number without the country code.";
    }
    Object.assign(fields,{zip_code:zip.slice(0,6),mobile_number:phone.slice(0,10),country:"India"});
    const value = Object.keys(errors).length ? null : {...fields,zip_code:Number(zip),mobile_number:phone ? Number(phone) : undefined};
    return {fields,value,errors};
}

function shipping(body, buyer) {
    const {addressId, shippingName:name, shippingAddress:address, shippingCity:city, shippingState:state,
        shippingZip:zip_code, shippingCountry:country, shippingPhone:mobile_number} = body;
    if (addressId) {
        const found = isObjectIdOrHexString(addressId) && buyer.addresses?.find(row=>String(row._id)===addressId);
        if (!found) return {errors:{addressId:"Choose an address saved in your account or enter a new one."}};
        return normalize(found);
    }
    return normalize({name,address,city,state,zip_code,country,mobile_number},{requirePhone:body.saveAddress==="on"});
}

module.exports = {normalize, shipping};
