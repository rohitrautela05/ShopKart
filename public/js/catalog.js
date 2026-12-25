const form = document.querySelector(".catalog-form");
const toggle = document.getElementById("refine-toggle");
const panel = document.getElementById("refine");
const sheet = document.createElement("dialog");
sheet.className = "sheet filter-sheet";
sheet.setAttribute("aria-labelledby","filter-heading");
panel.replaceWith(sheet);
sheet.append(panel);
const controls = Array.from(panel.querySelectorAll("input,select"));
const reset = () => {
    for (const field of controls) {
        if (field.type === "checkbox") field.checked = false;
        else field.value = "";
    }
};
let previous;
function showFilters() {
    if (sheet.open) return;
    previous = controls.map(field => [field.value, field.checked]);
    sheet.showModal();
    toggle.setAttribute("aria-expanded", "true");
}
document.getElementById("reset-filters").addEventListener("click", reset);
toggle.addEventListener("click", showFilters);
sheet.addEventListener("close", () => {
    if (sheet.open) return;
    toggle.setAttribute("aria-expanded", "false");
    controls.forEach((field,i) => {
        if (field.type === "checkbox") field.checked = previous[i][1];
        else field.value = previous[i][0];
    });
});
form.addEventListener("invalid", showFilters, true);
form.elements.sort.addEventListener("change", () => form.requestSubmit());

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
