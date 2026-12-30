(() => {
    const form = document.getElementById("checkoutForm");
    const fields = form.elements;
    const address = document.getElementById("manual-address");
    const estimate = document.getElementById("delivery-estimate");
    let currentEstimate, timer;
    function lookup() {
        const chosen = form.querySelector("[name=addressId]:checked");
        const saved = !!chosen.value;
        address.disabled = address.hidden = saved;
        fields.shippingPhone.required = fields.saveAddress.checked;
        const pin = saved ? chosen.dataset.pin : fields.shippingZip.value.trim();
        currentEstimate?.abort();
        clearTimeout(timer);
        if (!/^[1-9][0-9]{5}$/.test(pin)) {
            estimate.textContent = "Enter a six-digit PIN for a delivery estimate.";
            return;
        }
        estimate.textContent = "Checking delivery…";
        const {signal} = currentEstimate = new AbortController();
        timer = setTimeout(async () => {
            try {
                const response = await fetch("/api/payment/delivery/"+pin,{signal});
                if (!response.ok) throw new Error();
                const {days} = await response.json();
                if (signal.aborted) return;
                estimate.textContent = days ? "Estimated delivery in "+days+(days===1?" day":" days")+" to "+pin+"." :
                    "No estimate available for "+pin+". You can still place your order.";
            } catch {
                if (!signal.aborted) estimate.textContent = "Delivery estimate unavailable. You can still place your order.";
            }
        },250);
    }
    function method() {
        for (const group of form.querySelectorAll("[data-payment]")) {
            group.disabled = group.hidden = group.dataset.payment !== fields.paymentMethod.value;
        }
    }
    form.addEventListener("input",event => {
        if (["addressId","shippingZip","saveAddress"].includes(event.target.name)) lookup();
        if (event.target.name==="paymentMethod") method();
    });
    window.addEventListener("pageshow",()=>{ lookup(); method(); });

    // Replace the server-rendered quote and its token together. Personal fields stay in the form.
    let applying = false;
    document.addEventListener("submit",async event => {
        const coupon = event.target;
        if (!coupon.matches(".coupon-entry")) return;
        event.preventDefault();
        if (applying || form.dataset.busy) return;
        applying = true;
        const summary = coupon.closest(".checkout-summary");
        const feedback = coupon.querySelector("#coupon-feedback");
        const submit = summary.querySelector("#place-order");
        coupon.querySelector("button").disabled = submit.disabled = true;
        feedback.textContent = "Updating total…";
        try {
            const response = await fetch(coupon.action, {
                method:"POST", body:new URLSearchParams(new FormData(coupon))
            });
            const url = new URL(response.url);
            if (!response.ok || url.origin!==location.origin) throw new Error();
            if (url.pathname!=="/api/payment") return location.assign(url.href);
            const doc = new DOMParser().parseFromString(await response.text(),"text/html");
            const next = doc.querySelector(".checkout-summary");
            const token = doc.querySelector("[name=orderToken]")?.value;
            if (!next || !token) throw new Error();
            if (summary.dataset.context!==next.dataset.context) {
                feedback.classList.add("warning");
                feedback.textContent="Your items, prices or addresses changed. ";
                const review=document.createElement("a");
                review.href="/api/payment";
                review.className="text-action";
                review.textContent="Review checkout";
                feedback.append(review);
                review.focus();
                return;
            }
            const notice = next.querySelector("#coupon-feedback");
            notice.textContent = doc.querySelector(".feedback p")?.textContent || "Review your updated total.";
            if (doc.querySelector(".feedback.error")) notice.classList.add("warning");
            const months = fields.emiDuration.value;
            fields.emiDuration.replaceChildren(...doc.querySelectorAll("[name=emiDuration] option"));
            fields.emiDuration.value = months;
            fields.orderToken.value = token;
            summary.replaceWith(next);
            notice.focus({preventScroll:true});
        } catch {
            feedback.textContent = "Couldn’t confirm the total. Retry or refresh checkout before ordering.";
            feedback.classList.add("warning");
            coupon.querySelector("button").disabled = false;
        } finally {
            applying = false;
        }
    }, true);
    form.addEventListener("submit",event=>{
        if (applying || document.getElementById("place-order").disabled) event.preventDefault();
    });
})();
