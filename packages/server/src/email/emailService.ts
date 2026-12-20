import { Resend } from "resend";
import { logger } from "../utils/safeLogger";
import { isHostedEnvironment } from "../config/deploymentIdentity";

// Transactional Email Service for Derasarium
// Uses the official Resend Node SDK when RESEND_API_KEY is configured,
// with a safe offline fallback for local development and CI test suites.

export type EmailDeliveryResult = {
  success: boolean;
  messageId?: string;
  error?: string;
  previewUrl?: string;
  devFallback?: boolean;
};

export type SentEmailRecord = {
  to: string;
  subject: string;
  text: string;
  html: string;
  type: "verification" | "verification_otp" | "password_reset";
  rawToken: string;
  sentAt: Date;
};

const sentEmailsHistory: SentEmailRecord[] = [];
let cachedResend: { apiKey: string; client: Resend } | null = null;

function getResendClient(apiKey: string): Resend {
  if (!cachedResend || cachedResend.apiKey !== apiKey) {
    cachedResend = { apiKey, client: new Resend(apiKey) };
  }
  return cachedResend.client;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function getSentEmailsHistory(): readonly SentEmailRecord[] {
  return sentEmailsHistory;
}

export function clearSentEmailsHistory(): void {
  sentEmailsHistory.length = 0;
}

export function getAppBaseUrl(): string {
  return (
    process.env.APP_URL ||
    process.env.PUBLIC_APP_URL ||
    process.env.VITE_APP_URL ||
    "http://localhost:5173"
  ).replace(/\/$/, "");
}

export function getSenderEmail(): string {
  return process.env.EMAIL_FROM || "Derasarium <noreply@derasarium.com>";
}

export function isEmailDeliveryConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const apiKey = env.RESEND_API_KEY?.trim();
  const provider = (env.EMAIL_PROVIDER || "").trim().toLowerCase();
  if (!apiKey) return false;
  return provider === "" || provider === "resend";
}

function wrapEmailLayout(title: string, bodyHtml: string, footerText: string): string {
  return `
    <div style="background:#070a10;padding:32px 16px;font-family:Inter,system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#f3f6fc;">
      <div style="max-width:520px;margin:0 auto;background:#0e1420;border:1px solid #222d42;border-radius:16px;padding:28px;">
        <div style="font-family:'Space Grotesk',Inter,system-ui,sans-serif;font-size:18px;font-weight:700;letter-spacing:-0.02em;color:#10b981;margin:0 0 18px;">
          Derasarium
        </div>
        <h2 style="font-family:'Space Grotesk',Inter,system-ui,sans-serif;font-size:22px;font-weight:700;letter-spacing:-0.02em;color:#f3f6fc;margin:0 0 12px;">
          ${escapeHtml(title)}
        </h2>
        ${bodyHtml}
        <p style="font-size:12px;line-height:1.55;color:#8b9bb4;margin:28px 0 0;padding-top:16px;border-top:1px solid #222d42;">
          ${escapeHtml(footerText)}
        </p>
      </div>
    </div>
  `;
}

/**
 * Sends a 6-digit email verification OTP prior to account creation.
 */
export async function sendVerificationOtpEmail(
  to: string,
  code: string,
  expiresInMinutes = 10,
): Promise<EmailDeliveryResult> {
  const subject = `${code} is your Derasarium verification code`;
  const text = `Your Derasarium verification code is: ${code}\n\nEnter this 6-digit code to verify your email address and finish creating your account. This code expires in ${expiresInMinutes} minutes.\n\nIf you did not request this code, you can safely ignore this email.\n\n— Derasarium`;
  const html = wrapEmailLayout(
    "Verify your email",
    `
      <p style="font-size:15px;line-height:1.55;color:#cbd5e1;margin:0 0 20px;">
        Enter this 6-digit code to confirm your email address and finish creating your Derasarium account.
      </p>
      <div style="background:#151d2e;border:1px solid rgba(16,185,129,0.36);border-radius:12px;padding:18px 20px;text-align:center;margin:0 0 20px;">
        <span style="font-family:'JetBrains Mono',ui-monospace,'SFMono-Regular',Consolas,Menlo,monospace;font-size:32px;font-weight:700;letter-spacing:0.28em;color:#34d399;padding-left:0.28em;">
          ${escapeHtml(code)}
        </span>
      </div>
      <p style="font-size:13px;line-height:1.55;color:#8b9bb4;margin:0;">
        This code expires in ${expiresInMinutes} minutes and can only be used once.
      </p>
    `,
    "If you did not request this verification code, no account has been created and you can ignore this email.",
  );

  return deliverEmail({
    to,
    subject,
    text,
    html,
    type: "verification_otp",
    rawToken: code,
  });
}

/**
 * Sends a transactional verification email containing a secure verification URL.
 */
export async function sendVerificationEmail(
  to: string,
  username: string,
  rawToken: string,
): Promise<EmailDeliveryResult> {
  const baseUrl = getAppBaseUrl();
  const verifyUrl = `${baseUrl}/verify-email?token=${encodeURIComponent(rawToken)}`;
  const safeUsername = escapeHtml(username);
  const subject = "Verify your Derasarium account";
  const text = `Hello ${username},\n\nWelcome to Derasarium! Please verify your email address by clicking the link below:\n\n${verifyUrl}\n\nThis verification link expires in 24 hours.\n\nIf you did not register for a Derasarium account, you can safely ignore this email.\n\n— Derasarium`;
  const html = wrapEmailLayout(
    "Verify your Derasarium account",
    `
      <p style="font-size:15px;line-height:1.55;color:#cbd5e1;margin:0 0 12px;">
        Hello <strong style="color:#f3f6fc;">${safeUsername}</strong>,
      </p>
      <p style="font-size:15px;line-height:1.55;color:#cbd5e1;margin:0 0 24px;">
        Confirm your email address to complete your Derasarium account setup:
      </p>
      <p style="margin:0 0 24px;">
        <a href="${verifyUrl}" style="background:#10b981;color:#04130d;font-weight:700;font-size:14px;text-decoration:none;padding:12px 22px;border-radius:8px;display:inline-block;">
          Verify Email Address
        </a>
      </p>
      <p style="font-size:13px;line-height:1.55;color:#8b9bb4;margin:0;word-break:break-all;">
        Or copy this link into your browser:<br/>
        <a href="${verifyUrl}" style="color:#34d399;">${verifyUrl}</a>
      </p>
    `,
    "This link expires in 24 hours. If you did not create an account, you can ignore this email.",
  );

  return deliverEmail({
    to,
    subject,
    text,
    html,
    type: "verification",
    rawToken,
  });
}

/**
 * Sends a password reset email containing a secure single-use recovery link.
 */
export async function sendPasswordResetEmail(
  to: string,
  username: string,
  rawToken: string,
): Promise<EmailDeliveryResult> {
  const baseUrl = getAppBaseUrl();
  const resetUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
  const safeUsername = escapeHtml(username);
  const subject = "Reset your Derasarium password";
  const text = `Hello ${username},\n\nWe received a request to reset your Derasarium account password. Click the link below to set a new password:\n\n${resetUrl}\n\nThis password reset link expires in 1 hour and can only be used once.\n\nIf you did not request a password reset, your account is still secure and you can ignore this email.\n\n— Derasarium`;
  const html = wrapEmailLayout(
    "Reset your password",
    `
      <p style="font-size:15px;line-height:1.55;color:#cbd5e1;margin:0 0 12px;">
        Hello <strong style="color:#f3f6fc;">${safeUsername}</strong>,
      </p>
      <p style="font-size:15px;line-height:1.55;color:#cbd5e1;margin:0 0 24px;">
        We received a request to reset your Derasarium password. Click below to choose a new password:
      </p>
      <p style="margin:0 0 24px;">
        <a href="${resetUrl}" style="background:#10b981;color:#04130d;font-weight:700;font-size:14px;text-decoration:none;padding:12px 22px;border-radius:8px;display:inline-block;">
          Reset Password
        </a>
      </p>
      <p style="font-size:13px;line-height:1.55;color:#8b9bb4;margin:0;word-break:break-all;">
        Or copy this link into your browser:<br/>
        <a href="${resetUrl}" style="color:#34d399;">${resetUrl}</a>
      </p>
    `,
    "This single-use link expires in 1 hour. If you did not request a password reset, no action is needed.",
  );

  return deliverEmail({
    to,
    subject,
    text,
    html,
    type: "password_reset",
    rawToken,
  });
}

/**
 * Internal email dispatch dispatcher.
 */
async function deliverEmail(record: {
  to: string;
  subject: string;
  text: string;
  html: string;
  type: "verification" | "verification_otp" | "password_reset";
  rawToken: string;
}): Promise<EmailDeliveryResult> {
  // Raw recovery/OTP credentials are retained only in local bounded test history.
  if (!isHostedEnvironment()) {
    sentEmailsHistory.push({
      to: record.to,
      subject: record.subject,
      text: record.text,
      html: record.html,
      type: record.type,
      rawToken: record.rawToken,
      sentAt: new Date(),
    });
    if (sentEmailsHistory.length > 100) sentEmailsHistory.shift();
  }

  const provider = (process.env.EMAIL_PROVIDER || "").trim().toLowerCase();

  // 1. Official Resend Node SDK
  if (isEmailDeliveryConfigured()) {
    try {
      const resend = getResendClient(process.env.RESEND_API_KEY!.trim());
      const { data, error } = await resend.emails.send({
        from: getSenderEmail(),
        to: [record.to],
        subject: record.subject,
        text: record.text,
        html: record.html,
      });

      if (error) {
        logger.error(`[email] Resend SDK delivery failure: ${error.name} - ${error.message}`);
        return { success: false, error: error.message || "Resend email delivery failed." };
      }

      return { success: true, messageId: data?.id };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error("[email] Resend SDK network error:", message);
      return { success: false, error: message };
    }
  }

  // 2. Legacy SMTP flag (unsupported transport)
  if (provider === "smtp" && process.env.SMTP_HOST) {
    return { success: false, error: "SMTP transport is not implemented. Configure a supported email provider." };
  }

  // 3. Hosted fail-closed guard when no provider is configured
  if (isHostedEnvironment()) {
    return { success: false, error: "Transactional email provider is not configured." };
  }

  // 4. Safe local dev / CI test fallback (zero external network calls)
  if (process.env.NODE_ENV !== "test") {
    logger.info(
      `[email] [DEV FALLBACK:${record.type.toUpperCase()}] To ${record.to} | Subject: "${record.subject}"`,
    );
  }

  return {
    success: true,
    devFallback: true,
    messageId: `dev_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
  };
}
