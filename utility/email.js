const nodemailer = require("nodemailer");

/**
 * Single, reusable Nodemailer transporter using Brevo SMTP
 */
let transporter = null;

function getTransporter() {
    if (!transporter) {
        const host = process.env.BREVO_SMTP_HOST || "smtp-relay.brevo.com";
        const port = Number(process.env.BREVO_SMTP_PORT) || 2525;
        const user = process.env.BREVO_SMTP_USER;
        const pass = process.env.BREVO_SMTP_KEY;

        transporter = nodemailer.createTransport({
            host,
            port,
            secure: port === 465, // True for 465, false for 587/2525
            connectionTimeout: 10000, // 10s timeout to avoid hanging on blocked ports
            greetingTimeout: 10000,
            socketTimeout: 15000,
            auth: {
                user,
                pass
            }
        });
    }
    return transporter;
}

/**
 * Returns default sender format
 */
function getFromAddress() {
    const name = process.env.BREVO_FROM_NAME || "ShopKart";
    const email = process.env.BREVO_FROM_EMAIL || "support@shopkart.com";
    return `"${name}" <${email}>`;
}

/**
 * Send generic transactional email via Brevo SMTP
 */
async function sendEmail({ to, subject, text, html }) {
    if (!process.env.BREVO_SMTP_USER || !process.env.BREVO_SMTP_KEY) {
        console.warn("[OTP DEBUG] SMTP error: credentials_missing Brevo SMTP credentials not configured");
        return { success: false, reason: "Brevo SMTP credentials missing" };
    }

    try {
        const mailOptions = {
            from: getFromAddress(),
            to,
            subject,
            text,
            html
        };

        console.log("[OTP DEBUG] attempting SMTP send");
        const info = await getTransporter().sendMail(mailOptions);
        console.log("[OTP DEBUG] SMTP send completed successfully");
        return { success: true, messageId: info.messageId };
    } catch (err) {
        // Safe diagnostic logging: never log credentials or OTP
        const errCode = err.code || "UNKNOWN";
        console.error(`[OTP DEBUG] SMTP error: ${errCode} ${err.message}`);
        return { success: false, error: err.message, code: err.code };
    }
}

/**
 * Send Account Verification OTP Email
 */
async function sendVerificationEmail(to, otp) {
    console.log("[OTP DEBUG] email send function reached");
    const subject = "Verify your ShopKart account";
    const text = `ShopKart\nEmail Verification\n\nYour verification code is:\n${otp}\n\nThe code expires soon.\nDo not share this code with anyone.`;
    const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f9fafb; margin: 0; padding: 20px; color: #1f2937; }
        .card { max-width: 480px; margin: 0 auto; background: #ffffff; border-radius: 16px; padding: 32px; border: 1px solid #e5e7eb; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.05); }
        .brand { font-size: 24px; font-weight: 800; color: #2563eb; margin-bottom: 8px; }
        .title { font-size: 18px; font-weight: 700; color: #111827; margin-bottom: 16px; }
        .code-box { background: #f3f4f6; border-radius: 12px; padding: 20px; text-align: center; margin: 24px 0; }
        .code { font-size: 32px; font-weight: 800; letter-spacing: 6px; color: #1d4ed8; }
        .footer { font-size: 13px; color: #6b7280; line-height: 1.5; margin-top: 24px; border-top: 1px solid #f3f4f6; padding-top: 16px; }
      </style>
    </head>
    <body>
      <div class="card">
        <div class="brand">ShopKart</div>
        <div class="title">Email Verification</div>
        <p>Thank you for signing up with ShopKart! Please use the following 6-digit verification code to complete your registration:</p>
        <div class="code-box">
          <div class="code">${otp}</div>
        </div>
        <p><b>The code expires soon.</b></p>
        <p>Do not share this code with anyone.</p>
        <div class="footer">
          If you did not request this email, please ignore it. Your account security is our priority.
        </div>
      </div>
    </body>
    </html>
    `;

    return sendEmail({ to, subject, text, html });
}

/**
 * Send Password Reset OTP Email
 */
async function sendPasswordResetEmail(to, otp) {
    const subject = "Reset your ShopKart password";
    const text = `ShopKart\nPassword Reset\n\nYour password reset code is:\n${otp}\n\nThe code expires soon.\nDo not share this code with anyone.`;
    const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f9fafb; margin: 0; padding: 20px; color: #1f2937; }
        .card { max-width: 480px; margin: 0 auto; background: #ffffff; border-radius: 16px; padding: 32px; border: 1px solid #e5e7eb; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.05); }
        .brand { font-size: 24px; font-weight: 800; color: #2563eb; margin-bottom: 8px; }
        .title { font-size: 18px; font-weight: 700; color: #111827; margin-bottom: 16px; }
        .code-box { background: #fef2f2; border-radius: 12px; padding: 20px; text-align: center; margin: 24px 0; border: 1px solid #fee2e2; }
        .code { font-size: 32px; font-weight: 800; letter-spacing: 6px; color: #dc2626; }
        .footer { font-size: 13px; color: #6b7280; line-height: 1.5; margin-top: 24px; border-top: 1px solid #f3f4f6; padding-top: 16px; }
      </style>
    </head>
    <body>
      <div class="card">
        <div class="brand">ShopKart</div>
        <div class="title">Password Reset</div>
        <p>You requested a password reset for your ShopKart account. Use the code below to proceed:</p>
        <div class="code-box">
          <div class="code">${otp}</div>
        </div>
        <p><b>The code expires soon.</b></p>
        <p>Do not share this code with anyone.</p>
        <div class="footer">
          If you did not request a password reset, you can safely ignore this email. Your password remains unchanged.
        </div>
      </div>
    </body>
    </html>
    `;

    return sendEmail({ to, subject, text, html });
}

/**
 * Test Brevo SMTP transporter connection without sending an email
 */
async function verifyTransporter() {
    if (!process.env.BREVO_SMTP_USER || !process.env.BREVO_SMTP_KEY) {
        return { success: false, error: "Brevo credentials missing" };
    }
    try {
        await getTransporter().verify();
        return { success: true };
    } catch (err) {
        return { success: false, error: err.message };
    }
}

module.exports = {
    sendEmail,
    sendVerificationEmail,
    sendPasswordResetEmail,
    verifyTransporter,
    getTransporter
};
