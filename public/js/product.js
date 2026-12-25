(() => {
    const image = document.getElementById("main-photo");
    const buttons = document.querySelectorAll(".photo-choices button");
    for (const choice of buttons) {
        choice.addEventListener("click", () => {
            image.src = choice.querySelector("img").src;
            for (const button of buttons) button.setAttribute("aria-pressed", button === choice ? "true" : "false");
        });
    }
})();
