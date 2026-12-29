(() => {
    const menu = document.getElementById("mobile-menu");
    const trigger = document.getElementById("menu-toggle");
    const account = document.querySelector(".account-menu");
    trigger.addEventListener("click", () => {
        menu.showModal();
        trigger.setAttribute("aria-expanded", "true");
    });
    menu.addEventListener("close", () => trigger.setAttribute("aria-expanded", "false"));
    matchMedia("(min-width: 1050px)").addEventListener("change", event => {
        if (event.matches) menu.close();
        if (account) account.open = false;
    });
    document.addEventListener("click", event => {
        if (account && !account.contains(event.target)) account.open = false;
        event.target.closest("[data-dismiss]")?.closest(".feedback")?.remove();
        event.target.closest("[data-close]")?.closest("dialog")?.close();
        if (event.target.matches("dialog.sheet")) {
            const box = event.target.getBoundingClientRect();
            if (event.clientX < box.left || event.clientY < box.top) event.target.close();
        }
    });
    document.addEventListener("keydown", event => {
        if (event.key === "Escape" && account?.open) {
            account.open = false;
            account.querySelector("summary").focus();
        }
    });
    document.addEventListener("focusin", event => {
        if (account && !account.contains(event.target)) account.open = false;
    });
    const confirm = document.getElementById("action-confirm");
    document.addEventListener("submit", event => {
        const form = event.target;
        if (form.method !== "post" || event.defaultPrevented) return;
        if (form.dataset.busy) return event.preventDefault();
        const button = event.submitter;
        const message = button?.dataset.confirm || form.dataset.confirm;
        if (message && !form.dataset.approved) {
            event.preventDefault();
            confirm.querySelector("p").textContent = message;
            confirm.returnValue = "";
            confirm.onclose = () => {
                if (confirm.returnValue !== "confirm") return;
                form.dataset.approved = "1";
                form.requestSubmit(button || undefined);
                delete form.dataset.approved;
            };
            confirm.showModal();
            return;
        }
        form.dataset.busy = "1";
        form.setAttribute("aria-busy", "true");
        button?.classList.add("pending");
    });
    window.addEventListener("pageshow", () => {
        for (const form of document.querySelectorAll("form[data-busy]")) {
            delete form.dataset.busy;
            form.removeAttribute("aria-busy");
            form.querySelector(".pending")?.classList.remove("pending");
        }
    });
    function imageFallback(img) {
        if (img instanceof HTMLImageElement && !img.src.endsWith("/placeholder.svg")) {
            img.src = "/placeholder.svg";
        }
    }
    document.addEventListener("error", event => imageFallback(event.target), true);
    for (const img of document.images) if (img.complete && !img.naturalWidth) imageFallback(img);
})();

document.querySelector("[data-print]")?.addEventListener("click",()=>window.print());
