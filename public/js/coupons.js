(() => {
    const form = document.getElementById("coupon-form");
    if (!form) return;
    const fields = form.elements;
    function constraints() {
        const percent = fields.discountType.value === "PERCENTAGE";
        fields.maximumDiscount.disabled = !percent;
        if (percent) fields.discountValue.max = "100";
        else fields.discountValue.removeAttribute("max");
        fields.expiresAt.setCustomValidity(fields.startsAt.value && fields.expiresAt.value &&
            fields.startsAt.value >= fields.expiresAt.value ? "Choose an expiry after the start time." : "");
    }
    form.addEventListener("input",constraints);
    constraints();

    const input = document.getElementById("offer-search");
    const list = document.getElementById("offer-products");
    const message = document.getElementById("offer-message");
    let request, timer;
    input.addEventListener("keydown",event=>{
        if (event.key==="Enter") event.preventDefault();
    });
    input.addEventListener("input",()=>{
        clearTimeout(timer);
        request?.abort();
        request = new AbortController();
        const {signal} = request;
        message.textContent="Looking for products…";
        timer = setTimeout(async()=>{
            try {
                const url = new URL(input.dataset.source,location.origin);
                url.searchParams.set("q",input.value);
                const response = await fetch(url,{signal,headers:{Accept:"application/json"}});
                if (!response.ok) throw new Error();
                const products = await response.json();
                if (signal.aborted) return;
                const keep = [...list.querySelectorAll("input:checked")];
                const selected = new Set(keep.map(i=>i.value));
                const options = keep.map(i=>i.parentElement);
                for (const p of products) {
                    if (selected.has(p._id)) continue;
                    const check=document.createElement("input");
                    check.type="checkbox";
                    check.name="eligibleProducts";
                    check.value=p._id;
                    const label=document.createElement("label");
                    label.append(check,p.title+(p.sku?" · "+p.sku:""));
                    options.push(label);
                }
                list.replaceChildren(...options);
                list.scrollTop=0;
                message.textContent=(products.length===30?"First 30 matches":products.length===1?"1 match":products.length+" matches")+
                    ". Selected products stay checked.";
            } catch {
                if (!signal.aborted) message.textContent="Search unavailable. Your selections are safe. Try again.";
            }
        },240);
    });
})();
