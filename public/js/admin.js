(() => {
    const byId = id => document.getElementById(id);
    const menu = byId("rail"), trigger = byId("open-nav"), shade = byId("shade");
    const narrow = matchMedia("(max-width: 960px)");
    function navigation(open, restore=true) {
        document.body.classList.toggle("drawer",open);
        trigger.setAttribute("aria-expanded",String(open));
        menu.inert = narrow.matches && !open;
        shade.hidden = !open;
        byId("frame").inert = open;
        if (open) byId("close-nav").focus();
        else if (restore) trigger.focus();
    }
    navigation(false,false);
    trigger.onclick = () => navigation(true);
    byId("close-nav").onclick = shade.onclick = () => navigation(false);
    narrow.addEventListener("change",()=>navigation(false,false));
    document.addEventListener("keydown",event=>{
        if (event.key === "Escape" && !shade.hidden) navigation(false);
    });

    // Keep semantic headers in the DOM and display their labels in mobile cards.
    for (const table of document.querySelectorAll("table")) {
        const labels = Array.from(table.tHead.rows[0].cells,cell=>cell.textContent);
        for (const row of table.tBodies[0].rows) {
            Array.from(row.cells).forEach((cell,i)=>cell.dataset.label=labels[i]);
        }
    }
    for (const control of document.querySelectorAll("[data-dismiss]")) control.onclick=()=>control.parentElement.remove();
    document.querySelector("[data-print]")?.addEventListener("click",()=>window.print());
    const order = document.querySelector('select[name="orderStatus"]');
    if (order && byId("reason")) {
        const sync = () => {
            const cancel = order.value==="Cancelled";
            byId("reason").hidden=!cancel;
            order.form.elements.cancellationReason.required=cancel;
            order.form.elements.paymentStatus.disabled=cancel;
        };
        order.addEventListener("change",sync);
        sync();
    }
    const coupon = byId("coupon-form");
    if (coupon) {
        function validate() {
            const f = coupon.elements;
            const percent = f.discountType.value==="PERCENTAGE";
            f.maximumDiscount.disabled=!percent;
            if (percent) f.discountValue.max="100";
            else f.discountValue.removeAttribute("max");
            f.expiresAt.setCustomValidity(f.startsAt.value && f.expiresAt.value && f.expiresAt.value<=f.startsAt.value
                ? "Choose an expiry after the start time." : "");
        }
        coupon.addEventListener("input",validate);
        validate();
    }
    const dialog = byId("confirm");
    document.addEventListener("submit",event=>{
        const form=event.target;
        if (form.method!=="post") return;
        if (form.dataset.busy) { event.preventDefault(); return; }
        const button=event.submitter;
        const message=button?.dataset.confirm || form.dataset.confirm ||
            (form.elements.orderStatus?.value==="Cancelled" && "Cancel this order and restore its stock?");
        if (message && !form.dataset.approved) {
            event.preventDefault();
            dialog.querySelector("p").textContent=message;
            dialog.returnValue="";
            dialog.onclose=()=>{
                if (dialog.returnValue!=="confirm") return;
                form.dataset.approved="1";
                form.requestSubmit(button || undefined);
                delete form.dataset.approved;
            };
            dialog.showModal();
            return;
        }
        form.dataset.busy="1";
        form.setAttribute("aria-busy","true");
    });
    window.addEventListener("pageshow",()=>{
        for(const form of document.querySelectorAll("form[data-busy]")) {
            delete form.dataset.busy;
            form.removeAttribute("aria-busy");
        }
    });
})();
