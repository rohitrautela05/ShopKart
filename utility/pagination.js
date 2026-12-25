module.exports = function pagination(query, total, limit = 12) {
    const pages = Math.max(1, Math.ceil(total/limit));
    const page = Math.min(pages, Math.max(1, Number.parseInt(query.page,10) || 1));
    const params = new URLSearchParams();
    for (const [key,value] of Object.entries(query)) {
        if (typeof value === "string" && value && key !== "page" && key !== "_csrf") params.set(key,value);
    }
    function url(number) {
        const next = new URLSearchParams(params);
        next.set("page", number);
        return "?" + next;
    }
    return { page,pages,limit,url };
};
