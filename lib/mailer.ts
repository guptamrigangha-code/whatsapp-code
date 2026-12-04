import nodemailer, { type Transporter } from "nodemailer";

/**
 * SMTP mailer. When SMTP_HOST is unset (local dev, tests) no mail is sent
 * and callers treat verification as optional — registration auto-verifies.
 */

let transporter: Transporter | null = null;

export function smtpConfigured(): boolean {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function getTransporter() {
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT ?? 587);
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE === "true" || port === 465,
      auth: { user: process.env.SMTP_USER!, pass: process.env.SMTP_PASS! },
    });
  }
  return transporter;
}

/**
 * Send the OTP email. Returns true when the mail was accepted by the SMTP
 * server. The code appears only in the email, never in logs.
 */
export async function sendVerificationEmail(email: string, code: string): Promise<boolean> {
  if (!smtpConfigured()) return false;
  try {
    await getTransporter().sendMail({
      from: process.env.SMTP_FROM ?? process.env.SMTP_USER,
      to: email,
      subject: "Farchat verification code",
      text: `Your Farchat verification code is: ${code}\n\nIt expires in 10 minutes. If you did not request it, ignore this email.`,
      html: `
        <div style="font-family: ui-monospace, monospace; background: #0c0d10; color: #c9ccd4; padding: 2rem; border-radius: 8px;">
          <p style="color: #3fb950; margin: 0 0 1rem;">❯ farchat</p>
          <p>Your verification code:</p>
          <p style="font-size: 2rem; letter-spacing: 0.4em; color: #58a6ff;">${code}</p>
          <p style="color: #888;">Expires in 10 minutes. If you did not request it, ignore this email.</p>
        </div>`,
    });
    return true;
  } catch (err) {
    console.error("smtp send failed:", err instanceof Error ? err.message : err);
    return false;
  }
}
