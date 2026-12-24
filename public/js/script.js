document.addEventListener("DOMContentLoaded", function () {
    const productImg = document.querySelector(".productImg");
    const images = document.querySelectorAll(".isCheck");

    if (images && images.length && productImg) {
        images.forEach(image => {
            image.addEventListener("click", () => {
                if (productImg && image.src) {
                    productImg.src = image.src;
                }
            });
        });
    }
});
