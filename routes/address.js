const express = require("express");
const { Buyer } = require("../models/User");
const { isLoggedIn } = require("../middleware/middleware");
const mongoose = require("mongoose");
const router = express.Router();

// Require login for all address operations
router.use(isLoggedIn);

router.get("/", async (req, res) => {
    try {
        let currUserId = req.session.user._id;
        let user = await Buyer.findById(currUserId);
        if (!user) {
            req.flash("error", "Addresses are only available for buyer accounts.");
            return res.redirect("/api/user/profile");
        }
        res.render("user/Addresses/address.ejs", { user });
    } catch (err) {
        console.error(err);
        req.flash("error", "Failed to load addresses");
        res.redirect("/api/products");
    }
});

router.post("/", async (req, res) => {
    try {
        let currUserId = req.session.user._id;
        let user = await Buyer.findById(currUserId);
        if (!user) {
            req.flash("error", "Buyer account not found.");
            return res.redirect("/api/user/profile");
        }

        const { name, address, zip_code, city, state, country, mobile_number } = (req.body && req.body.address) ? req.body.address : {};

        if (!name || !address || !zip_code || !city || !state || !mobile_number) {
            req.flash("error", "All address fields including mobile number are required.");
            return res.redirect("/api/addresses");
        }

        const parsedZip = Number(zip_code);
        const parsedMobile = Number(mobile_number);

        if (isNaN(parsedZip) || isNaN(parsedMobile)) {
            req.flash("error", "Zip code and mobile number must be valid numbers.");
            return res.redirect("/api/addresses");
        }

        user.addresses.push({
            name: String(name).trim(),
            address: String(address).trim(),
            zip_code: parsedZip,
            city: String(city).trim(),
            state: String(state).trim(),
            country: country ? String(country).trim() : "India",
            mobile_number: parsedMobile
        });

        await user.save();
        req.flash("success", "Address Successfully Added");
        return res.redirect("/api/addresses");
    } catch (err) {
        console.error(err);
        req.flash("error", "Failed to add address");
        return res.redirect("/api/addresses");
    }
});

router.delete("/:id", async (req, res) => {
    try {
        let { id } = req.params;

        if (!id || !mongoose.Types.ObjectId.isValid(id)) {
            req.flash("error", "Invalid address ID");
            return res.redirect("/api/addresses");
        }

        let currUserId = req.session.user._id;
        let user = await Buyer.findById(currUserId);

        if (!user || !user.addresses || user.addresses.length === 0) {
            req.flash("error", "No addresses found.");
            return res.redirect("/api/addresses");
        }

        // Verify that the address belongs to the authenticated buyer
        let addressToBeDeletedIdx = user.addresses.findIndex(el => {
            return el && el._id && String(el._id) === String(id);
        });

        // Guard against -1 index to prevent accidental deletion of the last item
        if (addressToBeDeletedIdx === -1) {
            req.flash("error", "Address not found in your account.");
            return res.redirect("/api/addresses");
        }

        user.addresses.splice(addressToBeDeletedIdx, 1);
        await user.save();

        req.flash("success", "Address Deleted Successfully");
        return res.redirect("/api/addresses");
    } catch (err) {
        console.error(err);
        req.flash("error", "Failed to delete address");
        return res.redirect("/api/addresses");
    }
});

module.exports = router;