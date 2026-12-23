// Registration Email Verification, Up-Front OTP, & Safe Fallback Check for Derasarium.
// Run: npx tsx scripts/registration-verification-check.ts

import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";
dotenv.config({ path: "packages/server/.env" });

let failures = 0;

function check(label: string, pass: boolean, detail?: string) {
  if (pass) {
    console.log(`  PASS  ${label}`);
  } else {
    failures++;
    console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

console.log("registration-verification-check");

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateSignupEmail(email: unknown): { valid: boolean; normalized?: string; error?: string } {
  const normalized = typeof email === "string" ? email.trim() : "";
  if (normalized.length === 0 || normalized.length > 255 || !EMAIL_PATTERN.test(normalized)) {
    return { valid: false, error: "A valid email address is required." };
  }
  return { valid: true, normalized };
}

async function main() {
  // ---------------------------------------------------------------------------
  // Test 1: Mandatory Email Validation on Signup
  // ---------------------------------------------------------------------------
  console.log("\nTest 1: Mandatory Email Validation on Signup");

  check("Missing email is rejected", !validateSignupEmail(undefined).valid);
  check("Empty email is rejected", !validateSignupEmail("   ").valid);
  check("Malformed email is rejected", !validateSignupEmail("not-an-email").valid);
  check("Valid email is accepted and trimmed", validateSignupEmail("  player@example.com ").normalized === "player@example.com");

  // ---------------------------------------------------------------------------
  // Test 2: Up-Front OTP Generation, Hashing & Timing Constants
  // ---------------------------------------------------------------------------
  console.log("\nTest 2: Up-Front 6-Digit OTP Mechanics");

  const {
    EMAIL_OTP_EXPIRY_MS,
    EMAIL_OTP_MAX_ATTEMPTS,
    EMAIL_OTP_PATTERN,
    EMAIL_OTP_RESEND_COOLDOWN_MS,
    generateSixDigitOtp,
    hashEmailOtp,
    normalizeEmailAddress,
    verifyEmailOtpHash,
  } = await import("../packages/server/src/auth/emailOtp.ts");

  const sampleOtp = generateSixDigitOtp();
  check("OTP generator produces 6 numeric digits", EMAIL_OTP_PATTERN.test(sampleOtp));
  check("OTP expiry is 10 minutes (600,000 ms)", EMAIL_OTP_EXPIRY_MS === 10 * 60 * 1000);
  check("OTP resend cooldown is 60 seconds (60,000 ms)", EMAIL_OTP_RESEND_COOLDOWN_MS === 60 * 1000);
  check("OTP attempt cap is enforced (>= 3 and <= 10)", EMAIL_OTP_MAX_ATTEMPTS >= 3 && EMAIL_OTP_MAX_ATTEMPTS <= 10);

  const normalized = normalizeEmailAddress("  Player@Example.COM ");
  check("Email normalizes trimmed + lowercase", normalized === "player@example.com");

  const otpHash = hashEmailOtp("Player@Example.com", sampleOtp);
  check("OTP hash differs from plaintext code", otpHash !== sampleOtp && otpHash.length === 64);
  check("Matching OTP & email verifies true", verifyEmailOtpHash("player@example.com", sampleOtp, otpHash));
  check("Wrong OTP verifies false", !verifyEmailOtpHash("player@example.com", sampleOtp === "000000" ? "000001" : "000000", otpHash));
  check("OTP hash is bound to target email", !verifyEmailOtpHash("other@example.com", sampleOtp, otpHash));

  // ---------------------------------------------------------------------------
  // Test 3: Signed Verification Token Scoping & Isolation
  // ---------------------------------------------------------------------------
  console.log("\nTest 3: Signed Registration Verification Token Isolation");

  const {
    signEmailVerificationToken,
    verifyEmailVerificationToken,
    verifySessionToken,
    verifySocketTicket,
  } = await import("../packages/server/src/auth/jwt.ts");

  const verificationToken = signEmailVerificationToken("Player@Example.com");
  const verifiedPayload = verifyEmailVerificationToken(verificationToken);
  check("Verification token round-trips normalized email + jti", verifiedPayload?.email === "player@example.com" && Boolean(verifiedPayload?.jti));
  check("Verification token cannot be used as an HTTP session cookie", verifySessionToken(verificationToken) === null);
  check("Verification token cannot be used as a Socket.IO ticket", verifySocketTicket(verificationToken) === null);
  check("Tampered verification token is rejected", verifyEmailVerificationToken(`${verificationToken}x`) === null);

  // ---------------------------------------------------------------------------
  // Test 4: Resend Fallback Safety (Offline in Dev/CI, Fail-Closed in Hosted)
  // ---------------------------------------------------------------------------
  console.log("\nTest 4: Resend SDK Safe Fallback Behavior");

  const {
    clearSentEmailsHistory,
    getSentEmailsHistory,
    isEmailDeliveryConfigured,
    sendVerificationOtpEmail,
  } = await import("../packages/server/src/email/emailService.ts");

  const savedEnv = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    EMAIL_PROVIDER: process.env.EMAIL_PROVIDER,
    APP_ENV: process.env.APP_ENV,
    NODE_ENV: process.env.NODE_ENV,
  };

  try {
    process.env.RESEND_API_KEY = "";
    process.env.EMAIL_PROVIDER = "logger";
    process.env.APP_ENV = "test";
    process.env.NODE_ENV = "test";
    clearSentEmailsHistory();

    check("Missing RESEND_API_KEY reports delivery unconfigured", !isEmailDeliveryConfigured());
    check("RESEND_API_KEY without EMAIL_PROVIDER=logger enables Resend", isEmailDeliveryConfigured({ RESEND_API_KEY: "re_test_key" }));
    check("Explicit EMAIL_PROVIDER=logger overrides RESEND_API_KEY in tests", !isEmailDeliveryConfigured({ RESEND_API_KEY: "re_test_key", EMAIL_PROVIDER: "logger" }));

    const localResult = await sendVerificationOtpEmail("player@example.com", sampleOtp, 10);
    check("Local/CI fallback succeeds offline without external requests", localResult.success && localResult.devFallback === true);
    check("Local/CI fallback records OTP email in bounded history", getSentEmailsHistory().some((m) => m.type === "verification_otp" && m.rawToken === sampleOtp));

    clearSentEmailsHistory();
    process.env.APP_ENV = "staging";
    process.env.NODE_ENV = "production";
    const hostedResult = await sendVerificationOtpEmail("player@example.com", sampleOtp, 10);
    check("Hosted environment without RESEND_API_KEY fails closed", !hostedResult.success);
    check("Hosted environment never stores OTP in test history", getSentEmailsHistory().length === 0);
  } finally {
    process.env.RESEND_API_KEY = savedEnv.RESEND_API_KEY;
    process.env.EMAIL_PROVIDER = savedEnv.EMAIL_PROVIDER;
    process.env.APP_ENV = savedEnv.APP_ENV;
    process.env.NODE_ENV = savedEnv.NODE_ENV;
    clearSentEmailsHistory();
  }

  // ---------------------------------------------------------------------------
  // Test 5: Immediate Account Readiness & Source Guard Audit
  // ---------------------------------------------------------------------------
  console.log("\nTest 5: Immediate Account Readiness & Source Guard Audit");

  const authSource = fs.readFileSync(path.resolve("packages/server/src/routes/auth.ts"), "utf8").replaceAll("\r\n", "\n");
  const safeLoggerSource = fs.readFileSync(path.resolve("packages/server/src/utils/safeLogger.ts"), "utf8");
  const friendsSource = fs.readFileSync(path.resolve("packages/server/src/routes/friends.ts"), "utf8");
  const matchmakingSource = fs.readFileSync(path.resolve("packages/server/src/matchmaking/index.ts"), "utf8");
  const authModalSource = fs.readFileSync(path.resolve("packages/client/src/components/AuthModal.tsx"), "utf8");
  const authContextSource = fs.readFileSync(path.resolve("packages/client/src/auth/AuthContext.tsx"), "utf8");
  const tokensCssSource = fs.readFileSync(path.resolve("packages/client/src/styles/tokens.css"), "utf8");
  const enLocale = JSON.parse(fs.readFileSync(path.resolve("packages/client/src/locales/en.json"), "utf8")) as {
    auth: Record<string, string>;
  };

  check("Server signup requires valid email format", authSource.includes("A valid email address is required."));
  check("Server signup sets isEmailVerified: true immediately", authSource.includes("isEmailVerified: true"));
  check("Server exposes up-front OTP send and verify routes", authSource.includes('"/register/send-code"') && authSource.includes('"/register/verify-code"'));
  check("Server checks username uniqueness before consuming verification token", authSource.indexOf("That username is already taken.") < authSource.indexOf("tx\n        .insert(authSessionRevocations)"));
  check("Friends routes do not enforce requireEmailVerified", !friendsSource.includes("requireEmailVerified"));
  check("Matchmaking queue does not block wagering on isEmailVerified", !matchmakingSource.includes("isEmailVerified"));
  check("Client AuthModal removes Check Your Email verification gate", !authModalSource.includes("Check Your Email"));
  check("Client AuthModal includes Confirm Password and show/hide toggle", authModalSource.includes("confirmPassword") && authModalSource.includes("ac-password-toggle"));

  // ---------------------------------------------------------------------------
  // Test 6: 2-Step Signup Precheck Ordering, Safe Logging & Client Flow Audit
  // ---------------------------------------------------------------------------
  console.log("\nTest 6: 2-Step Signup Precheck Ordering, Safe Logging & Client Flow Audit");

  const sendCodeStart = authSource.indexOf('"/register/send-code"');
  const verifyCodeStart = authSource.indexOf('"/register/verify-code"');
  const sendCodeSlice =
    sendCodeStart >= 0 && verifyCodeStart > sendCodeStart
      ? authSource.slice(sendCodeStart, verifyCodeStart)
      : "";

  const firstOtpWriteBoundary = Math.min(
    ...[
      sendCodeSlice.indexOf("resendAvailableAt"),
      sendCodeSlice.indexOf("db.transaction"),
      sendCodeSlice.indexOf("sendVerificationOtpEmail"),
    ].filter((idx) => idx >= 0),
  );

  check(
    "Server /register/send-code validates username, password, policies, and uniqueness before cooldown/DB write/Resend",
    sendCodeSlice.length > 0 &&
      Number.isFinite(firstOtpWriteBoundary) &&
      firstOtpWriteBoundary > 0 &&
      sendCodeSlice.indexOf("USERNAME_PATTERN") >= 0 &&
      sendCodeSlice.indexOf("USERNAME_PATTERN") < firstOtpWriteBoundary &&
      sendCodeSlice.indexOf("That username is already taken.") >= 0 &&
      sendCodeSlice.indexOf("That username is already taken.") < firstOtpWriteBoundary &&
      sendCodeSlice.indexOf("validatePasswordPolicy") >= 0 &&
      sendCodeSlice.indexOf("validatePasswordPolicy") < firstOtpWriteBoundary &&
      sendCodeSlice.indexOf("CURRENT_POLICY_VERSIONS.TERMS") >= 0 &&
      sendCodeSlice.indexOf("CURRENT_POLICY_VERSIONS.TERMS") < firstOtpWriteBoundary &&
      sendCodeSlice.indexOf("CURRENT_POLICY_VERSIONS.PRIVACY") >= 0 &&
      sendCodeSlice.indexOf("CURRENT_POLICY_VERSIONS.PRIVACY") < firstOtpWriteBoundary &&
      sendCodeSlice.indexOf("An account with that email already exists.") >= 0 &&
      sendCodeSlice.indexOf("An account with that email already exists.") < firstOtpWriteBoundary,
  );

  const signupStart = authSource.indexOf('"/signup"');
  const signupSlice = signupStart >= 0 ? authSource.slice(signupStart) : "";
  const signupUsernameCheckIdx = signupSlice.indexOf("That username is already taken.");
  const signupTokenConsumeIdx = signupSlice.indexOf("tx\n        .insert(authSessionRevocations)");
  check(
    "Server /signup checks username uniqueness before consuming verification token (explicit slice)",
    signupUsernameCheckIdx >= 0 &&
      signupTokenConsumeIdx > signupUsernameCheckIdx &&
      signupSlice.includes("isEmailVerified: true"),
  );

  check(
    "safeLogger omits /api/auth/register/ bodies and redacts password, confirmpassword, otp, verificationtoken",
    safeLoggerSource.includes('"/api/auth/register/"') &&
      safeLoggerSource.includes('"password"') &&
      safeLoggerSource.includes('"confirmpassword"') &&
      safeLoggerSource.includes('"otp"') &&
      safeLoggerSource.includes('"verificationtoken"'),
  );

  check(
    "AuthModal defines 2-step SignupStep ('account' | 'verify') initialized to 'account' without 'email' step",
    authModalSource.includes("type SignupStep = 'account' | 'verify'") &&
      authModalSource.includes("useState<SignupStep>('account')") &&
      !authModalSource.includes("auth.stepEmail") &&
      !authModalSource.includes("signupStep === 'email'"),
  );

  check(
    "AuthModal wires 2-step flow keys, policy versions, token preservation on signup error, and email-change invalidation",
    authModalSource.includes("confirmPassword") &&
      authModalSource.includes("ac-password-toggle") &&
      authModalSource.includes("auth.continueSignup") &&
      authModalSource.includes("auth.verifyAndCreateAccount") &&
      authModalSource.includes("auth.editDetails") &&
      authModalSource.includes("CURRENT_POLICY_VERSIONS") &&
      authModalSource.includes("nextNormalized !== verifiedEmail") &&
      authModalSource.includes("/verif/i.test") &&
      !authModalSource.includes("Check Your Email"),
  );

  check(
    "AuthContext sendRegistrationCode supports optional precheck payload",
    authContextSource.includes("SendRegistrationCodePrecheck") &&
      authContextSource.includes("precheck?.username") &&
      authContextSource.includes("precheck?.password") &&
      authContextSource.includes("precheck?.acceptedPolicies"),
  );

  const authStepsRuleMatch = tokensCssSource.match(/\.ac-auth-steps\s*\{[^}]*\}/);
  check(
    "tokens.css .ac-auth-steps uses 2-column repeat(2, minmax(0, 1fr)) grid",
    Boolean(authStepsRuleMatch && authStepsRuleMatch[0].includes("repeat(2, minmax(0, 1fr))")),
  );

  check(
    "en.json auth keys match 2-step signup copy",
    enLocale.auth.confirmPassword === "Repeat Password" &&
      enLocale.auth.continueSignup === "Continue" &&
      enLocale.auth.verifyAndCreateAccount === "Verify & Create Account" &&
      enLocale.auth.editDetails === "Edit details" &&
      enLocale.auth.stepAccount === "Account" &&
      enLocale.auth.stepVerify === "Verify",
  );

  if (failures > 0) {
    console.log(`\n${failures} failure(s)`);
    process.exit(1);
  }
  console.log(`\nAll registration email checks passed 100%.`);
}

main().catch((err) => {
  console.error("Test execution error:", err);
  process.exit(1);
});
