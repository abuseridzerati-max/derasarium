// DB-free Behavioral + Static Invariant Verification for Cloudflare Turnstile
// & Cookie-Free Cloudflare Web Analytics.
// Run: npx tsx scripts/cloudflare-turnstile-analytics-check.ts

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";

// Force unreachable DB and local test JWT secret before importing server modules.
process.env.DATABASE_URL = "postgresql://unused@127.0.0.1:1/derasarium_application_unreachable";
process.env.JWT_SECRET = process.env.JWT_SECRET || "local-regression-only-not-a-hosted-signing-key";
process.env.APP_ENV = "test";
process.env.NODE_ENV = "test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let passed = 0;
let failed = 0;

function check(label: string, ok: boolean, detail?: string): void {
  if (ok) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function readUtf8(relPath: string): string {
  return readFileSync(path.join(root, relPath), "utf8");
}

async function withServer(
  app: express.Express,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    server.close();
    throw new Error("Failed to bind ephemeral test server");
  }
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function main() {
  console.log("=== Cloudflare Turnstile & Web Analytics Verification ===\n");

  const {
    isTurnstileEnforced,
    verifyTurnstileToken,
    requireTurnstile,
  } = await import("../packages/server/src/auth/turnstile.ts");
  const { validateStartupConfig } = await import("../packages/server/src/config/startup.ts");
  const { redactSensitiveData } = await import("../packages/server/src/utils/safeLogger.ts");
  const {
    normalizeCloudflareAnalyticsToken,
    injectCloudflareAnalyticsHtml,
  } = await import("../packages/client/cfAnalytics.ts");
  const { authRouter } = await import("../packages/server/src/routes/auth.ts");
  const { usersRouter } = await import("../packages/server/src/routes/users.ts");

  // ---------------------------------------------------------------------------
  // Behavioral Tests (Red -> Green)
  // ---------------------------------------------------------------------------
  console.log("--- Behavioral Tests ---");

  // 1. Local dev & test with secret/flag unset -> fails open, zero fetch calls
  {
    let fetchCalls = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCalls++;
      throw new Error("should not call fetch");
    };
    const devEnv: NodeJS.ProcessEnv = { APP_ENV: "development", NODE_ENV: "development" };
    const testEnv: NodeJS.ProcessEnv = { APP_ENV: "test", NODE_ENV: "test" };
    const devRes = await verifyTurnstileToken({
      token: undefined,
      expectedAction: "register",
      env: devEnv,
      fetchImpl: mockFetch,
    });
    const testRes = await verifyTurnstileToken({
      token: "",
      expectedAction: "register",
      env: testEnv,
      fetchImpl: mockFetch,
    });
    check(
      "Behavioral: local dev/test without Turnstile secret or flag fails open with zero fetch calls",
      !isTurnstileEnforced(devEnv) &&
        !isTurnstileEnforced(testEnv) &&
        devRes.ok === true &&
        devRes.bypassed === true &&
        testRes.ok === true &&
        testRes.bypassed === true &&
        fetchCalls === 0,
      `dev=${JSON.stringify(devRes)}, test=${JSON.stringify(testRes)}, fetchCalls=${fetchCalls}`,
    );
  }

  // 2. TURNSTILE_ENABLED=true with missing/blank secret -> fails closed, zero fetch calls
  {
    let fetchCalls = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCalls++;
      throw new Error("should not call fetch");
    };
    const envMissing: NodeJS.ProcessEnv = {
      APP_ENV: "development",
      NODE_ENV: "development",
      TURNSTILE_ENABLED: "true",
      TURNSTILE_SECRET_KEY: "   ",
    };
    const res = await verifyTurnstileToken({
      token: "some-token",
      expectedAction: "register",
      env: envMissing,
      fetchImpl: mockFetch,
    });
    check(
      "Behavioral: TURNSTILE_ENABLED=true with missing/blank secret fails closed without calling Cloudflare",
      isTurnstileEnforced(envMissing) && res.ok === false && fetchCalls === 0,
      `enforced=${isTurnstileEnforced(envMissing)}, res=${JSON.stringify(res)}, fetchCalls=${fetchCalls}`,
    );
  }

  // 3. Configured secret rejects missing, empty, non-string, or >2048-char tokens without calling Cloudflare
  {
    let fetchCalls = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCalls++;
      throw new Error("should not call fetch");
    };
    const envConfigured: NodeJS.ProcessEnv = {
      APP_ENV: "staging",
      NODE_ENV: "production",
      TURNSTILE_ENABLED: "true",
      TURNSTILE_SECRET_KEY: "test-secret-placeholder",
      ALLOWED_ORIGINS: "https://staging.derasarium.com",
    };
    const rMissing = await verifyTurnstileToken({ token: undefined, env: envConfigured, fetchImpl: mockFetch });
    const rEmpty = await verifyTurnstileToken({ token: "   ", env: envConfigured, fetchImpl: mockFetch });
    const rNonStr = await verifyTurnstileToken({ token: 12345, env: envConfigured, fetchImpl: mockFetch });
    const rTooLong = await verifyTurnstileToken({
      token: "x".repeat(2049),
      env: envConfigured,
      fetchImpl: mockFetch,
    });
    check(
      "Behavioral: missing, blank, non-string, and >2048-char tokens fail closed with zero fetch calls",
      !rMissing.ok && !rEmpty.ok && !rNonStr.ok && !rTooLong.ok && fetchCalls === 0,
      `fetchCalls=${fetchCalls}`,
    );
  }

  // 4. Valid token -> exact POST to siteverify with form-urlencoded body, clean remoteip, hostname & action check
  {
    let capturedUrl = "";
    let capturedMethod = "";
    let capturedContentType = "";
    let capturedBody = "";
    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedMethod = String(init?.method ?? "");
      const headers = new Headers(init?.headers);
      capturedContentType = headers.get("content-type") ?? "";
      capturedBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          success: true,
          hostname: "staging.derasarium.com",
          action: "register",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };
    const envConfigured: NodeJS.ProcessEnv = {
      APP_ENV: "staging",
      NODE_ENV: "production",
      TURNSTILE_ENABLED: "true",
      TURNSTILE_SECRET_KEY: "test-secret-placeholder",
      ALLOWED_ORIGINS: "https://staging.derasarium.com",
    };
    const res = await verifyTurnstileToken({
      token: "valid-token-abc",
      remoteIp: "::ffff:203.0.113.9",
      expectedAction: "register",
      env: envConfigured,
      fetchImpl: mockFetch,
    });
    const params = new URLSearchParams(capturedBody);
    check(
      "Behavioral: valid token calls siteverify with POST form-urlencoded secret/response/clean remoteip and passes",
      res.ok === true &&
        !res.bypassed &&
        capturedUrl === "https://challenges.cloudflare.com/turnstile/v0/siteverify" &&
        capturedMethod === "POST" &&
        capturedContentType.includes("application/x-www-form-urlencoded") &&
        params.get("secret") === "test-secret-placeholder" &&
        params.get("response") === "valid-token-abc" &&
        params.get("remoteip") === "203.0.113.9",
      `res=${JSON.stringify(res)}, url=${capturedUrl}, remoteip=${params.get("remoteip")}`,
    );
  }

  // 5. Failure modes: success:false, wrong hostname, wrong action, HTTP 500, network/timeout error -> all fail closed
  {
    const envConfigured: NodeJS.ProcessEnv = {
      APP_ENV: "staging",
      NODE_ENV: "production",
      TURNSTILE_ENABLED: "true",
      TURNSTILE_SECRET_KEY: "test-secret-placeholder",
      ALLOWED_ORIGINS: "https://staging.derasarium.com",
    };
    const makeJsonFetch = (body: unknown, status = 200): typeof fetch =>
      async () =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        });
    const rFalse = await verifyTurnstileToken({
      token: "tok",
      expectedAction: "register",
      env: envConfigured,
      fetchImpl: makeJsonFetch({ success: false, "error-codes": ["invalid-input-response"] }),
    });
    const rHost = await verifyTurnstileToken({
      token: "tok",
      expectedAction: "register",
      env: envConfigured,
      fetchImpl: makeJsonFetch({ success: true, hostname: "evil.example.com", action: "register" }),
    });
    const rAction = await verifyTurnstileToken({
      token: "tok",
      expectedAction: "register",
      env: envConfigured,
      fetchImpl: makeJsonFetch({ success: true, hostname: "staging.derasarium.com", action: "login" }),
    });
    const r500 = await verifyTurnstileToken({
      token: "tok",
      expectedAction: "register",
      env: envConfigured,
      fetchImpl: makeJsonFetch({ error: "boom" }, 500),
    });
    const rThrow = await verifyTurnstileToken({
      token: "tok",
      expectedAction: "register",
      env: envConfigured,
      fetchImpl: async () => {
        throw new Error("timeout");
      },
    });
    check(
      "Behavioral: siteverify success:false, wrong hostname, wrong action, HTTP 500, and network errors all fail closed",
      !rFalse.ok && !rHost.ok && !rAction.ok && !r500.ok && !rThrow.ok,
      `false=${rFalse.ok} host=${rHost.ok} action=${rAction.ok} 500=${r500.ok} throw=${rThrow.ok}`,
    );
  }

  // 6. Express integration: authRouter (/register/send-code, /signup), usersRouter (/me/referral 401), direct requireTurnstile middleware
  {
    const savedSecret = process.env.TURNSTILE_SECRET_KEY;
    const savedEnabled = process.env.TURNSTILE_ENABLED;
    const savedOrigins = process.env.ALLOWED_ORIGINS;
    process.env.TURNSTILE_SECRET_KEY = "test-secret-placeholder";
    process.env.TURNSTILE_ENABLED = "true";
    process.env.ALLOWED_ORIGINS = "https://staging.derasarium.com";

    try {
      const app = express();
      app.use(express.json());
      app.use("/api/auth", authRouter);
      app.use("/api/users", usersRouter);

      const mockFetchPass: typeof fetch = async () =>
        new Response(
          JSON.stringify({ success: true, hostname: "staging.derasarium.com", action: "referral" }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      const mockFetchFail: typeof fetch = async () =>
        new Response(
          JSON.stringify({ success: false, "error-codes": ["invalid-input-response"] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );

      app.post(
        "/test/referral-pass",
        requireTurnstile({ action: "referral", fetchImpl: mockFetchPass }),
        (_req, res) => res.json({ ok: true }),
      );
      app.post(
        "/test/referral-fail",
        requireTurnstile({ action: "referral", fetchImpl: mockFetchFail }),
        (_req, res) => res.json({ ok: true }),
      );

      await withServer(app, async (baseUrl) => {
        const sendCodeRes = await fetch(`${baseUrl}/api/auth/register/send-code`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: "player@example.com" }),
        });
        const sendCodeJson = (await sendCodeRes.json().catch(() => ({}))) as Record<string, unknown>;

        const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ username: "tester1", email: "player@example.com", password: "StrongPassword!2026" }),
        });
        const signupJson = (await signupRes.json().catch(() => ({}))) as Record<string, unknown>;

        const unauthReferralRes = await fetch(`${baseUrl}/api/users/me/referral`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ referralCode: "TEST2026" }),
        });

        const directFailRes = await fetch(`${baseUrl}/test/referral-fail`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ "cf-turnstile-response": "bad-token" }),
        });
        const directFailJson = (await directFailRes.json().catch(() => ({}))) as Record<string, unknown>;

        const directPassRes = await fetch(`${baseUrl}/test/referral-pass`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ "cf-turnstile-response": "good-token" }),
        });
        const directPassJson = (await directPassRes.json().catch(() => ({}))) as Record<string, unknown>;

        check(
          "Behavioral: POST /api/auth/register/send-code without token returns HTTP 403 TURNSTILE_VERIFICATION_FAILED",
          sendCodeRes.status === 403 && sendCodeJson.code === "TURNSTILE_VERIFICATION_FAILED",
          `status=${sendCodeRes.status}, body=${JSON.stringify(sendCodeJson)}`,
        );
        check(
          "Behavioral: POST /api/auth/signup without token returns HTTP 403 TURNSTILE_VERIFICATION_FAILED",
          signupRes.status === 403 && signupJson.code === "TURNSTILE_VERIFICATION_FAILED",
          `status=${signupRes.status}, body=${JSON.stringify(signupJson)}`,
        );
        check(
          "Behavioral: unauthenticated POST /api/users/me/referral still fails cheaply with HTTP 401 before Turnstile",
          unauthReferralRes.status === 401,
          `status=${unauthReferralRes.status}`,
        );
        check(
          "Behavioral: requireTurnstile middleware rejects invalid token with 403 and allows valid token with 200",
          directFailRes.status === 403 &&
            directFailJson.code === "TURNSTILE_VERIFICATION_FAILED" &&
            directPassRes.status === 200 &&
            directPassJson.ok === true,
          `fail=${directFailRes.status}, pass=${directPassRes.status}`,
        );
      });
    } finally {
      if (savedSecret === undefined) delete process.env.TURNSTILE_SECRET_KEY;
      else process.env.TURNSTILE_SECRET_KEY = savedSecret;
      if (savedEnabled === undefined) delete process.env.TURNSTILE_ENABLED;
      else process.env.TURNSTILE_ENABLED = savedEnabled;
      if (savedOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
      else process.env.ALLOWED_ORIGINS = savedOrigins;
    }
  }

  // 7. validateStartupConfig Turnstile rules
  {
    const baseValidLocal: NodeJS.ProcessEnv = {
      APP_ENV: "development",
      NODE_ENV: "development",
      DATABASE_URL: "postgresql://user:pass@127.0.0.1:5432/derasarium_dev",
      JWT_SECRET: "a-very-long-development-secret-value-for-startup-check-123456",
    };
    const rMissingSecret = validateStartupConfig({
      ...baseValidLocal,
      TURNSTILE_ENABLED: "true",
      TURNSTILE_SECRET_KEY: "",
    });
    const rInvalidFlag = validateStartupConfig({
      ...baseValidLocal,
      TURNSTILE_ENABLED: "maybe",
    });
    const rValidBoth = validateStartupConfig({
      ...baseValidLocal,
      TURNSTILE_ENABLED: "true",
      TURNSTILE_SECRET_KEY: "test-secret-placeholder",
    });
    const rValidOmitted = validateStartupConfig(baseValidLocal);
    check(
      "Behavioral: validateStartupConfig rejects TURNSTILE_ENABLED=true without secret, rejects invalid flag, and accepts valid configs",
      !rMissingSecret.valid &&
        rMissingSecret.errors.some((e) => e.includes("TURNSTILE_SECRET_KEY")) &&
        !rInvalidFlag.valid &&
        rInvalidFlag.errors.some((e) => e.includes("TURNSTILE_ENABLED")) &&
        rValidBoth.valid &&
        rValidOmitted.valid,
      `missing=${JSON.stringify(rMissingSecret.errors)}, invalid=${JSON.stringify(rInvalidFlag.errors)}`,
    );
  }

  // 8. safeLogger redacts Turnstile fields
  {
    const redacted = redactSensitiveData({
      "cf-turnstile-response": "raw-turnstile-token-value",
      turnstileToken: "another-raw-token",
      TURNSTILE_SECRET_KEY: "secret-key-value",
      safeField: "visible",
    });
    check(
      "Behavioral: redactSensitiveData redacts cf-turnstile-response, turnstileToken, and TURNSTILE_SECRET_KEY",
      redacted["cf-turnstile-response"] === "[REDACTED]" &&
        redacted.turnstileToken === "[REDACTED]" &&
        redacted.TURNSTILE_SECRET_KEY === "[REDACTED]" &&
        redacted.safeField === "visible",
      JSON.stringify(redacted),
    );
  }

  // 9. Cloudflare Web Analytics HTML injection
  {
    const sampleHtml = "<!doctype html><html><body><div id=\"root\"></div></body></html>";
    const validHex = "0123456789abcdef0123456789abcdef";
    const rUnset = injectCloudflareAnalyticsHtml(sampleHtml, undefined);
    const rBlank = injectCloudflareAnalyticsHtml(sampleHtml, "   ");
    const rXss = injectCloudflareAnalyticsHtml(sampleHtml, `"><script>alert(1)</script>`);
    const rValid = injectCloudflareAnalyticsHtml(sampleHtml, `  ${validHex}  `);
    const expectedTag = `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token":"${validHex}"}'></script>`;
    check(
      "Behavioral: injectCloudflareAnalyticsHtml ignores unset/blank/malformed tokens and injects exact beacon before </body> for valid token",
      normalizeCloudflareAnalyticsToken(undefined) === null &&
        normalizeCloudflareAnalyticsToken(`"><script>`) === null &&
        normalizeCloudflareAnalyticsToken(validHex) === validHex &&
        rUnset === sampleHtml &&
        rBlank === sampleHtml &&
        rXss === sampleHtml &&
        rValid.includes(`${expectedTag}</body>`),
      `rValid=${rValid}`,
    );
  }

  // ---------------------------------------------------------------------------
  // Static Invariant Guards (explicitly labeled)
  // ---------------------------------------------------------------------------
  console.log("\n--- Static Invariant Guards ---");

  // S1. packages/client/vercel.json CSP & deployment guard
  {
    const vercelRaw = readUtf8("packages/client/vercel.json");
    const vercel = JSON.parse(vercelRaw) as {
      git?: { deploymentEnabled?: { main?: boolean } };
      headers?: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
    };
    const rootHeaders = vercel.headers?.find((h) => h.source === "/(.*)")?.headers ?? [];
    const csp = rootHeaders.find((h) => h.key === "Content-Security-Policy")?.value ?? "";
    const cspRo = rootHeaders.find((h) => h.key === "Content-Security-Policy-Report-Only")?.value ?? "";
    const directives = Object.fromEntries(
      cspRo
        .split(";")
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
          const [name, ...rest] = part.split(/\s+/);
          return [name, rest.join(" ")];
        }),
    );

    check(
      "Static guard: packages/client/vercel.json CSP allows Cloudflare Turnstile & Web Analytics while preserving existing security/git invariants",
      vercel.git?.deploymentEnabled?.main === false &&
        csp.includes("frame-ancestors 'none'") &&
        csp.includes("base-uri 'self'") &&
        csp.includes("object-src 'none'") &&
        (directives["script-src"] ?? "").includes("'sha256-owVDajgdHnIQh7Dxcwm8j67xOME+eS5Ozw/Ka/c5Dwc='") &&
        (directives["script-src"] ?? "").includes("https://challenges.cloudflare.com") &&
        (directives["script-src"] ?? "").includes("https://static.cloudflareinsights.com") &&
        (directives["frame-src"] ?? "").includes("https://challenges.cloudflare.com") &&
        (directives["connect-src"] ?? "").includes("https://challenges.cloudflare.com") &&
        (directives["connect-src"] ?? "").includes("https://cloudflareinsights.com") &&
        (directives["frame-ancestors"] ?? "") === "'none'" &&
        (directives["base-uri"] ?? "") === "'self'" &&
        (directives["object-src"] ?? "") === "'none'",
      `cspRo=${cspRo}`,
    );
  }

  // S2. Zero hardcoded real Turnstile keys/secrets in git-tracked files
  {
    const secretRe = /0x4AAAAAAG[A-Za-z0-9_-]{10,}/;
    const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" })
      .split(/\r?\n/)
      .map((f) => f.trim())
      .filter(Boolean);
    const hits: string[] = [];
    for (const rel of tracked) {
      if (/\.(?:png|jpe?g|ico|webp|gif|woff2?)$/i.test(rel)) continue;
      const full = path.join(root, rel);
      if (!existsSync(full)) continue;
      if (secretRe.test(readFileSync(full, "utf8"))) {
        hits.push(rel);
      }
    }
    check(
      "Static guard: zero hardcoded real Cloudflare Turnstile keys/secrets committed in git-tracked files",
      hits.length === 0,
      hits.join(", "),
    );
  }

  // S3. Client TurnstileWidget, lib/turnstile.ts retry cleanup, AuthModal, ProfilePage, and server users.ts wiring
  {
    const widgetExists = existsSync(path.join(root, "packages/client/src/components/TurnstileWidget.tsx"));
    const widgetSrc = widgetExists ? readUtf8("packages/client/src/components/TurnstileWidget.tsx") : "";
    const loaderSrc = readUtf8("packages/client/src/lib/turnstile.ts");
    const authModalSrc = readUtf8("packages/client/src/components/AuthModal.tsx");
    const profileSrc = readUtf8("packages/client/src/pages/ProfilePage.tsx");
    const usersSrc = readUtf8("packages/server/src/routes/users.ts");
    const purpleRe = /#(?:8b5cf6|7c3aed|6d28d9|a855f7|c084fc|ec4899|f472b6)/i;

    check(
      "Static guard: TurnstileWidget uses dark theme with zero purple/pink, loader removes failed script tags for Retry, and AuthModal/ProfilePage/users.ts wire Turnstile",
      widgetExists &&
        widgetSrc.includes("theme: 'dark'") &&
        !purpleRe.test(widgetSrc) &&
        loaderSrc.includes("targetScript.remove()") &&
        authModalSrc.includes("TurnstileWidget") &&
        profileSrc.includes("TurnstileWidget") &&
        profileSrc.includes("'cf-turnstile-response'") &&
        usersSrc.includes("requireTurnstile"),
    );
  }

  console.log(`\nCloudflare Turnstile & Web Analytics check: ${passed} PASS, ${failed} FAIL`);
  if (failed > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("Test execution error:", err);
  process.exit(1);
});
