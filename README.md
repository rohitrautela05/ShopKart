# ShopKart

ShopKart is a full-stack e-commerce web application built with Node.js, Express, MongoDB (Mongoose), and EJS.

## Features

- **Product Catalog**: Multi-parameter search, category filtering, price range, stock, discount, and sorting.
- **Authentication**: Direct account registration and password-based login for Buyers and Sellers. Passwords hashed securely using bcrypt with salt rounds of 12.
- **Security**: Strict session-bound CSRF protection, input validation via Joi, IDOR protections, and authentication rate limiting (`authLimiter`).
- **Shopping Cart & Wishlist**: Server-validated cart quantities, atomic inventory decrements, and live total calculations.
- **Checkout & Orders**: Simulated payment flows (Card, UPI, EMI, Cash on Delivery) with immutable address snapshots and atomic concurrency locks.
- **Role-Based Access Control**: Strict boundaries between Buyer, Seller, and Admin roles.

## Authentication Architecture

- **Registration**: Direct account creation with immediate login availability. Account creation does **not** require email verification, and no OTPs are issued.
- **Login**: Direct username and password authentication without email verification enforcement.
- **Password Management**: Authenticated users can change their password from their profile (`/api/user/profile/change-password`) by providing their existing password. Unauthenticated "Forgot Password" / email-based password recovery is intentionally not supported.
- **Email Services**: Zero external email dependencies. No SMTP, Brevo, Resend, or Nodemailer services are used.

## Getting Started

### Prerequisites
- Node.js (v20+ or v22+)
- MongoDB Atlas or local MongoDB instance

### Installation
1. Clone the repository and install dependencies:
   ```bash
   npm install
   ```

2. Configure environment variables in `.env` based on `.env.example`:
   ```env
   PORT=8080
   NODE_ENV=development
   SESSION_SECRET=your_session_secret
   MONGODB_ATLAS_URI=mongodb+srv://...
   CLOUDINARY_CLOUD_NAME=...
   CLOUDINARY_KEY=...
   CLOUDINARY_SECRET=...
   PIXABAY_API_KEY=...
   ```

3. Run the development server:
   ```bash
   npm start
   ```
