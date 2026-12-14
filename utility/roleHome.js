module.exports = function roleHome(role) {
    if (role === "admin") return "/api/admin/dashboard";
    if (role === "seller") return "/api/seller/dashboard";
    return "/api/products";
};
