const productImg = document.querySelector(".productImg");
const images = document.querySelectorAll(".isCheck");
const payButton = document.querySelector(".payNow")

if (images && images.length && productImg) {
    images.forEach(image => {
        image.addEventListener("click", () => {
            if (productImg) {
                productImg.src = image.src;
            }
        });
    });
}


const shippingDate = document.querySelectorAll(".shippingDate");
if (shippingDate) {
    function getRandomDateNext2Months() {
        const today = new Date();

        // Randomly add 0, 1, or 2 months
        const randomMonthOffset = Math.floor(Math.random() * 3); // 0, 1, 2
        const targetDate = new Date(today);
        targetDate.setMonth(today.getMonth() + randomMonthOffset);

        // Random day in that month (1-28 to keep it safe)
        const randomDay = Math.floor(Math.random() * 28) + 1;
        targetDate.setDate(randomDay);

        // Format date like "23 May"
        const day = targetDate.getDate();
        const monthName = targetDate.toLocaleString('default', { month: 'short' });

        return `${day} ${monthName}`;
    }
    for (let shippingDateProduct of shippingDate) {
        shippingDateProduct.innerText += `Get it by ${getRandomDateNext2Months()}`
    }
}
let categories = document.querySelectorAll(".category");

let getBackgroundImg = (text, category) => {
    // Curated gradient styling to prevent leaking third-party API credentials in frontend bundles
    const gradients = [
        "linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)",
        "linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%)",
        "linear-gradient(135deg, #10b981 0%, #059669 100%)",
        "linear-gradient(135deg, #f59e0b 0%, #d97706 100%)",
        "linear-gradient(135deg, #ec4899 0%, #be185d 100%)",
        "linear-gradient(135deg, #8b5cf6 0%, #6d28d9 100%)"
    ];
    let hash = 0;
    for (let i = 0; i < text.length; i++) {
        hash = text.charCodeAt(i) + ((hash << 5) - hash);
    }
    const colorIndex = Math.abs(hash) % gradients.length;
    category.style.backgroundImage = gradients[colorIndex];
    category.style.backgroundSize = "cover";
    category.style.backgroundPosition = "center";
};

if (categories) {
    categories.forEach((category) => {
        let categoryName = category.innerText.trim();
        getBackgroundImg(categoryName, category);
    });

}