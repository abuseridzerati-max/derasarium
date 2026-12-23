// Comprehensive Request Logging & Persistence Audit Test Script for Derasarium.
// Run: npx tsx scripts/request-logging-audit-check.ts

import dotenv from "dotenv";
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

console.log("request-logging-audit-check");

async function main() {
  const { redactSensitiveData, requestLoggerMiddleware, logger } = await import("../packages/server/src/utils/safeLogger.ts");

  // ---------------------------------------------------------------------------
  // Test 1: Sensitive Credential Redaction (Passwords, Tokens, Keys)
  // ---------------------------------------------------------------------------
  console.log("\nTest 1: Sensitive Credential Redaction");

  const sensitivePayload = {
    username: "test_player",
    password: "SuperSecretPassword123!",
    passwordHash: "$2b$10$abcdefghijklmnopqrstuvwxyz1234567890",
    token: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc",
    apiKey: "ak_live_999888777666555444333222111",
    cookie: "ac_session=s%3Ajwt_token_val; Path=/",
    authorization: "Bearer secret_bearer_token",
    nested: {
      secret: "nested_secret_val",
      refreshToken: "rt_1234567890",
    },
  };

  const redacted = redactSensitiveData(sensitivePayload);

  check("Password field is redacted", redacted.password === "[REDACTED]");
  check("PasswordHash field is redacted", redacted.passwordHash === "[REDACTED]");
  check("Token field is redacted", redacted.token === "[REDACTED]");
  check("ApiKey field is redacted", redacted.apiKey === "[REDACTED]");
  check("Cookie field is redacted", redacted.cookie === "[REDACTED]");
  check("Authorization field is redacted", redacted.authorization === "[REDACTED]");
  check("Nested secret field is redacted", redacted.nested.secret === "[REDACTED]");
  check("Nested refreshToken field is redacted", redacted.nested.refreshToken === "[REDACTED]");
  check("Non-sensitive username field preserved", redacted.username === "test_player");

  // ---------------------------------------------------------------------------
  // Test 2: Payload Size Truncation (Large Strings & Large Input Logs)
  // ---------------------------------------------------------------------------
  console.log("\nTest 2: Payload Size Truncation");

  const oversizedString = "A".repeat(1000);
  const redactedString = redactSensitiveData(oversizedString);

  check("Oversized string (>500 chars) is truncated", typeof redactedString === "string" && redactedString.includes("[TRUNCATED 1000 chars]"));

  const oversizedInputLog = Array.from({ length: 50 }, (_, i) => ({ tick: i, action: "move_right" }));
  const redactedLog = redactSensitiveData(oversizedInputLog);

  check("Oversized array (>10 items) is sliced with summary item", Array.isArray(redactedLog) && redactedLog.some((item) => typeof item === "string" && item.includes("more items")));

  // ---------------------------------------------------------------------------
  // Test 3: Sensitive Route Body Omission Verification
  // ---------------------------------------------------------------------------
  console.log("\nTest 3: Sensitive Route Body Omission");

  const messages: string[] = [];
  const original = logger.warn;
  try {
    logger.warn = (...args) => { messages.push(JSON.stringify(args)); };
    for (const [path, route] of [
      ['/api/auth/login', '/login'],
      ['/api/competitions/private/privateValue', '/private/:code'],
      ['/api/privateValue', undefined],
    ] as const) {
      const req = { path, method: 'POST', route: route && { path: route }, ip: '192.0.2.100',
        body: { password: 'privateValue' }, query: { code: 'privateValue' } };
      const res = { statusCode: 400, on: (_: string, callback: () => void) => callback() };
      requestLoggerMiddleware(req as Parameters<typeof requestLoggerMiddleware>[0],
        res as unknown as Parameters<typeof requestLoggerMiddleware>[1], () => {});
    }
  } finally {
    logger.warn = original;
  }
  check("Sensitive authentication endpoints omit full request body logging", messages[0].includes("SENSITIVE_PATH_BODY_OMITTED"));
  check("Log only registered route patterns and omit raw IP and request data", messages.length === 3 &&
    messages[1].includes('/private/:code') && messages[2].includes('[unmatched]') &&
    !messages.some(line => /privateValue|192\.0\.2\.100/.test(line)));

  if (failures > 0) {
    console.log(`\n${failures} failure(s)`);
    process.exit(1);
  }
  console.log(`\nAll request logging audit checks passed 100%.`);
}

main().catch((err) => {
  console.error("Test execution error:", err);
  process.exit(1);
});
