const passwordToggle = document.getElementById("toggle-password");
const loginPassword = document.getElementById("userPassword");

passwordToggle.hidden = false;
passwordToggle.addEventListener("click", () => {
    const reveal = loginPassword.type === "password";
    loginPassword.type = reveal ? "text" : "password";
    passwordToggle.setAttribute("aria-label", reveal ? "Hide password" : "Show password");
    passwordToggle.querySelector("i").className = reveal ? "fa-solid fa-eye-slash" : "fa-solid fa-eye";
});
