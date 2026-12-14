const form = document.querySelector(".catalog-form");
const toggle = document.getElementById("refine-toggle");
const panel = document.getElementById("refine");
function expand(open) {
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
}
expand(false);
toggle.addEventListener("click", () => expand(panel.hidden));
panel.addEventListener("keydown", event => {
    if (event.key === "Escape") {
        expand(false);
        toggle.focus();
    }
});
form.addEventListener("invalid", () => expand(true), true);
form.elements.sort.addEventListener("change", () => form.requestSubmit());
const selected = document.querySelector(".catalog-tabs [aria-current]");
if (selected) selected.parentElement.scrollLeft = selected.offsetLeft - selected.parentElement.offsetLeft - 12;

const field = form.elements.q;
const suggestions = document.getElementById("suggestions");
let timer;
field.addEventListener("input", () => {
    clearTimeout(timer);
    suggestions.replaceChildren();
    const term = field.value;
    if (term.trim().length < 2) return;
    timer = setTimeout(async () => {
        try {
            const response = await fetch("/api/products/suggestions?q=" + encodeURIComponent(term));
            const titles = await response.json();
            if (field.value === term) suggestions.replaceChildren(...titles.map(t => new Option(t,t)));
        } catch { /* Search can still be submitted without suggestions. */ }
    },300);
});
