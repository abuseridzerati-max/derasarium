import "dotenv/config";
import dotenv from "dotenv";
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

if (!process.env.JWT_SECRET) {
  dotenv.config({ path: "packages/server/.env" });
}

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const EMAIL_OTP_LENGTH = 6;
export const EMAIL_OTP_PATTERN = /^\d{6}$/;
export const EMAIL_OTP_EXPIRY_MS = 10 * 60 * 1000; // 10 minutes
export const EMAIL_OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
export const EMAIL_OTP_MAX_ATTEMPTS = 5;

function requireOtpSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET is not set — copy packages/server/.env.example to .env and fill it in.");
  }
  return secret;
}

export function normalizeEmailAddress(email: unknown): string {
  return typeof email === "string" ? email.trim().toLowerCase() : "";
}

export function isValidEmailAddress(email: string): boolean {
  return email.length > 0 && email.length <= 255 && EMAIL_PATTERN.test(email);
}

export function generateSixDigitOtp(): string {
  return randomInt(0, 1_000_000).toString().padStart(EMAIL_OTP_LENGTH, "0");
}

export function hashEmailOtp(email: string, code: string): string {
  const normalizedEmail = normalizeEmailAddress(email);
  return createHmac("sha256", requireOtpSecret())
    .update(`derasarium-email-otp-v1:${normalizedEmail}:${code}`)
    .digest("hex");
}

export function verifyEmailOtpHash(email: string, code: string, storedHash: string): boolean {
  if (!EMAIL_OTP_PATTERN.test(code) || typeof storedHash !== "string" || storedHash.length === 0) {
    return false;
  }
  const computed = Buffer.from(hashEmailOtp(email, code), "utf8");
  const expected = Buffer.from(storedHash, "utf8");
  if (computed.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(computed, expected);
}
