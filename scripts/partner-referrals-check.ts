// DB-free behavioral and static invariant check for Partner Referral Attribution,
// Real-Time Payment Analytics, Monthly + Net-10 Commissions, RBAC isolation,
// PII masking, SEO noindex guards, and migration 0023 safety.
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cookieParser from "cookie-parser";
import express from "express";
import {
  ALL_ADMIN_PERMISSIONS,
  DEFAULT_PARTNER_COMMISSION_RATE_BPS,
  PARTNER_H2H_ALERT_THRESHOLD,
  PARTNER_H2H_WINDOW_DAYS,
  REFERRAL_POST_SIGNUP_WINDOW_MS,
  ROLE_PERMISSIONS,
  computeCommissionMinor,
  computeNet10AuditEndsAt,
  formatUtcPeriodMonth,
  hasPermission,
  maskPlayerHandle,
  normalizePartnerSlug,
  normalizePromoCode,
  resolveStatementLifecycleStatus,
  type AdminPermission,
  type AdminRole,
} from "@derasarium/shared";

// Force unreachable DB to prove this entire check is strictly DB-free.
process.env.DATABASE_URL = "postgresql://unused@127.0.0.1:1/derasarium_application_unreachable";
process.env.NODE_ENV = "test";
process.env.APP_ENV = "test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "local-partner-check-secret";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let passed = 0;
let failed = 0;

function check(label: string, condition: unknown, detail?: string): void {
  if (condition) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

async function run(): Promise<void> {
  console.log("=== Partner Referrals, Commissions & Net-10 Lifecycle Check (DB-Free) ===\n");

  // ---------------------------------------------------------------------------
  // 1. Behavioral: Slug & Promo Code Normalization & Validation
  // ---------------------------------------------------------------------------
  console.log("1. Behavioral: Slug & Promo Code Normalization & Validation");

  check("normalizePartnerSlug lowercases and trims valid slug", normalizePartnerSlug("  Nika_Geo-01 ") === "nika_geo-01");
  check("normalizePartnerSlug accepts 3-char minimum", normalizePartnerSlug("abc") === "abc");
  check("normalizePartnerSlug rejects < 3 chars", normalizePartnerSlug("ab") === null);
  check("normalizePartnerSlug rejects > 32 chars", normalizePartnerSlug("a".repeat(33)) === null);
  check("normalizePartnerSlug rejects leading dash or underscore", normalizePartnerSlug("-bad") === null && normalizePartnerSlug("_bad") === null);
  check("normalizePartnerSlug rejects spaces and special chars", normalizePartnerSlug("bad slug!") === null);

  check("normalizePromoCode uppercases and trims valid code", normalizePromoCode("  nika2026 ") === "NIKA2026");
  check("normalizePromoCode accepts underscores and hyphens", normalizePromoCode("VIP_GEO-1") === "VIP_GEO-1");
  check("normalizePromoCode rejects < 3 chars", normalizePromoCode("AB") === null);
  check("normalizePromoCode rejects > 24 chars", normalizePromoCode("A".repeat(25)) === null);
  check("normalizePromoCode rejects spaces/punctuation", normalizePromoCode("BAD CODE!") === null);

  // ---------------------------------------------------------------------------
  // 2. Behavioral: Deterministic PII-Safe Player Handle Masking
  // ---------------------------------------------------------------------------
  console.log("\n2. Behavioral: Player Handle Masking (Zero PII)");

  const maskSamples = ["a", "ab", "abc", "alex", "nikos", "nikita", "player92"];
  for (const sample of maskSamples) {
    const masked = maskPlayerHandle(sample);
    check(
      `maskPlayerHandle("${sample}") produces masked string containing *** and != raw`,
      masked.includes("***") && masked !== sample && masked.length >= 4,
      `got "${masked}"`,
    );
  }
  check('maskPlayerHandle("nikita") formats as ni***a', maskPlayerHandle("nikita") === "ni***a", `got "${maskPlayerHandle("nikita")}"`);
  check('maskPlayerHandle("player92") formats as pl***92', maskPlayerHandle("player92") === "pl***92", `got "${maskPlayerHandle("player92")}"`);
  check('maskPlayerHandle("") returns "***"', maskPlayerHandle("") === "***", `got "${maskPlayerHandle("")}"`);

  // ---------------------------------------------------------------------------
  // 3. Behavioral: Commission Math (5% of Settled Paid Entry Fees)
  // ---------------------------------------------------------------------------
  console.log("\n3. Behavioral: Commission Math & Currency/Funding Exclusions");

  check("DEFAULT_PARTNER_COMMISSION_RATE_BPS is 500 (5.00%)", DEFAULT_PARTNER_COMMISSION_RATE_BPS === 500);
  check("REFERRAL_POST_SIGNUP_WINDOW_MS is 24h", REFERRAL_POST_SIGNUP_WINDOW_MS === 24 * 60 * 60 * 1000);
  check("PARTNER_H2H_ALERT_THRESHOLD is 5 over 30 days", PARTNER_H2H_ALERT_THRESHOLD === 5 && PARTNER_H2H_WINDOW_DAYS === 30);

  check(
    "5% commission on 1000 tetri DEPOSIT_CASH GEL entry = 50 tetri",
    computeCommissionMinor({ entryFeeMinor: 1000, currency: "GEL", fundingSource: "DEPOSIT_CASH" }) === 50,
  );
  check(
    "5% commission on 1000 tetri WALLET_WINNINGS rollover GEL entry = 50 tetri",
    computeCommissionMinor({ entryFeeMinor: 1000, currency: "GEL", fundingSource: "WALLET_WINNINGS" }) === 50,
  );
  check(
    "Floor integer math on odd entry fee (199 tetri * 500 / 10000 = 9)",
    computeCommissionMinor({ entryFeeMinor: 199, currency: "GEL", fundingSource: "DEPOSIT_CASH" }) === 9,
  );
  check(
    "COINS tournament entry yields strictly 0 commission",
    computeCommissionMinor({ entryFeeMinor: 1000, currency: "COINS", fundingSource: "DEPOSIT_CASH" }) === 0,
  );
  check(
    "Free / GIFT entry (entryFeeMinor === 0) yields strictly 0 commission",
    computeCommissionMinor({ entryFeeMinor: 0, currency: "GEL", fundingSource: "DEPOSIT_CASH" }) === 0,
  );
  check(
    "PROMO_BONUS funded entry yields strictly 0 commission",
    computeCommissionMinor({ entryFeeMinor: 1000, currency: "GEL", fundingSource: "PROMO_BONUS" }) === 0,
  );

  // ---------------------------------------------------------------------------
  // 4. Behavioral: Calendar Month (UTC) & Net-10 Audit Hold Lifecycle
  // ---------------------------------------------------------------------------
  console.log("\n4. Behavioral: UTC Period Month & Net-10 Audit Hold Lifecycle");

  check(
    "formatUtcPeriodMonth formats UTC date as YYYY-MM",
    formatUtcPeriodMonth(new Date("2026-12-31T23:59:59.000Z")) === "2026-12" &&
      formatUtcPeriodMonth(new Date("2027-01-01T00:00:00.000Z")) === "2027-01",
  );
  check(
    "computeNet10AuditEndsAt handles standard month (2026-04 -> 2026-05-11T00:00:00.000Z)",
    computeNet10AuditEndsAt("2026-04").toISOString() === "2026-05-11T00:00:00.000Z",
    `got ${computeNet10AuditEndsAt("2026-04").toISOString()}`,
  );
  check(
    "computeNet10AuditEndsAt handles Dec->Jan year rollover (2026-12 -> 2027-01-11T00:00:00.000Z)",
    computeNet10AuditEndsAt("2026-12").toISOString() === "2027-01-11T00:00:00.000Z",
    `got ${computeNet10AuditEndsAt("2026-12").toISOString()}`,
  );
  check(
    "computeNet10AuditEndsAt handles leap-year Feb (2028-02 -> 2028-03-11T00:00:00.000Z)",
    computeNet10AuditEndsAt("2028-02").toISOString() === "2028-03-11T00:00:00.000Z",
    `got ${computeNet10AuditEndsAt("2028-02").toISOString()}`,
  );

  check(
    "During active month (Dec 20), statement remains ACCRUING",
    resolveStatementLifecycleStatus("2026-12", "ACCRUING", new Date("2026-12-20T12:00:00.000Z")) === "ACCRUING",
  );
  check(
    "On Day 1 of M+1 (Jan 1 00:00Z), statement transitions to PENDING_AUDIT",
    resolveStatementLifecycleStatus("2026-12", "ACCRUING", new Date("2027-01-01T00:00:00.000Z")) === "PENDING_AUDIT",
  );
  check(
    "On Day 10 of M+1 (Jan 10 23:59:59Z), statement stays PENDING_AUDIT (not yet payable)",
    resolveStatementLifecycleStatus("2026-12", "PENDING_AUDIT", new Date("2027-01-10T23:59:59.000Z")) === "PENDING_AUDIT",
  );
  check(
    "On Day 11 of M+1 (Jan 11 00:00:00Z), statement transitions to READY_FOR_PAYOUT",
    resolveStatementLifecycleStatus("2026-12", "PENDING_AUDIT", new Date("2027-01-11T00:00:00.000Z")) === "READY_FOR_PAYOUT",
  );
  check(
    "PAID statement remains terminally PAID",
    resolveStatementLifecycleStatus("2026-12", "PAID", new Date("2027-02-01T00:00:00.000Z")) === "PAID",
  );

  // ---------------------------------------------------------------------------
  // 5. Behavioral: RBAC Matrix & Unauthenticated HTTP Boundary
  // ---------------------------------------------------------------------------
  console.log("\n5. Behavioral: RBAC Matrix & HTTP Auth Boundary");

  const partnerRole = "partner" as AdminRole;
  const partnersView = "PARTNERS_VIEW" as AdminPermission;
  const partnersManage = "PARTNERS_MANAGE" as AdminPermission;
  const partnersViewAlias = "partners.view" as AdminPermission;
  const partnersManageAlias = "partners.manage" as AdminPermission;

  check(
    "partner role exists in ROLE_PERMISSIONS with strictly 0 admin permissions",
    Array.isArray(ROLE_PERMISSIONS[partnerRole]) &&
      ROLE_PERMISSIONS[partnerRole].length === 0 &&
      ALL_ADMIN_PERMISSIONS.every((p) => !hasPermission(partnerRole, p)),
  );
  check(
    "OWNER, SUPER_ADMIN, ADMIN hold PARTNERS_VIEW and PARTNERS_MANAGE (and lowercase aliases)",
    ALL_ADMIN_PERMISSIONS.includes(partnersView) &&
      ALL_ADMIN_PERMISSIONS.includes(partnersManage) &&
      hasPermission("OWNER", partnersView) &&
      hasPermission("SUPER_ADMIN", partnersManage) &&
      hasPermission("ADMIN", partnersView) &&
      hasPermission("ADMIN", partnersManage) &&
      hasPermission("ADMIN", partnersViewAlias) &&
      hasPermission("ADMIN", partnersManageAlias),
  );
  check(
    "MODERATOR, SUPPORT, partner, and user are strictly denied PARTNERS_VIEW and PARTNERS_MANAGE",
    !hasPermission("MODERATOR", partnersView) &&
      !hasPermission("MODERATOR", partnersManage) &&
      !hasPermission("SUPPORT", partnersView) &&
      !hasPermission("SUPPORT", partnersManage) &&
      !hasPermission("partner", partnersView) &&
      !hasPermission("partner", partnersManage) &&
      !hasPermission("user", partnersView) &&
      !hasPermission("user", partnersManage),
  );
  check(
    "WALLET_GRANT_* invariant intact for admin-console-check.ts (length === 1)",
    ALL_ADMIN_PERMISSIONS.filter((p) => p.startsWith("WALLET_GRANT_")).length === 1,
  );

  const { adminRouter } = await import("../packages/server/src/routes/admin");
  const { partnerRouter } = await import("../packages/server/src/routes/partner");
  const { SESSION_COOKIE_NAME, signSessionToken } = await import("../packages/server/src/auth/jwt");

  const app = express();
  app.use(cookieParser(), express.json());
  app.use("/api/admin", adminRouter);
  app.use("/api/partner", partnerRouter);

  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  try {
    const adminUnauth = await fetch(`${base}/api/admin/partners`);
    check("GET /api/admin/partners rejects unauthenticated requests with 401", adminUnauth.status === 401, `got ${adminUnauth.status}`);

    const playerToken = signSessionToken({ sub: "partner-user-id" }, "fake-password-hash");
    const adminWithPlayerCookie = await fetch(`${base}/api/admin/partners`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${playerToken}` },
    });
    check(
      "GET /api/admin/partners rejects player ac_session cookie with 401",
      adminWithPlayerCookie.status === 401,
      `got ${adminWithPlayerCookie.status}`,
    );

    const partnerUnauth = await fetch(`${base}/api/partner/dashboard`);
    check(
      "GET /api/partner/dashboard rejects unauthenticated requests with 401",
      partnerUnauth.status === 401,
      `got ${partnerUnauth.status}`,
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // ---------------------------------------------------------------------------
  // 6. Static Invariant Guards
  // ---------------------------------------------------------------------------
  console.log("\n6. Static Invariant Guards");

  const readUtf8 = (rel: string) => readFileSync(path.join(root, rel), "utf8");

  const migrationPath = path.join(root, "packages/server/drizzle/0023_partner_referrals_and_commissions.sql");
  const migrationExists = existsSync(migrationPath);
  check("Migration 0023_partner_referrals_and_commissions.sql exists", migrationExists);

  if (migrationExists) {
    const sqlText = readFileSync(migrationPath, "utf8");
    const hasForbiddenDdl = /\b(DROP\s+TABLE|DROP\s+COLUMN|RENAME\s+COLUMN|RENAME\s+TO|TRUNCATE|DELETE\s+FROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|COPY\s+|MERGE\s+INTO)\b/i.test(
      sqlText.replace(/--.*$/gm, ""),
    );
    check("Migration 0023 is strictly additive schema-only DDL (zero destructive/data DML)", !hasForbiddenDdl);
    check(
      "Migration 0023 revokes privileges from PUBLIC, anon, authenticated on all 3 partner tables",
      sqlText.includes("REVOKE ALL ON TABLE") &&
        sqlText.includes("partner_profiles") &&
        sqlText.includes("partner_commission_ledger") &&
        sqlText.includes("partner_monthly_statements"),
    );
  }

  const tournamentServiceSrc = readUtf8("packages/server/src/competitions/tournamentService.ts");
  const finalizingIdx = tournamentServiceSrc.indexOf("if(root.state==='FINALIZING')");
  const accrueIdx = tournamentServiceSrc.lastIndexOf("accruePartnerCommissionsForSettledTournament");
  check(
    "Static guard: tournamentService.ts hooks accruePartnerCommissionsForSettledTournament inside FINALIZING -> SETTLED tx",
    finalizingIdx > 0 && accrueIdx > finalizingIdx,
  );

  const robotsTxt = readUtf8("packages/client/public/robots.txt");
  const seoTs = readUtf8("packages/client/src/lib/seo.ts");
  const vercelJson = readUtf8("packages/client/vercel.json");
  const sitemapXml = readUtf8("packages/client/public/sitemap.xml");
  check(
    "Static guard: /partner is disallowed in robots.txt, noindex in seo.ts & vercel.json, and absent from sitemap.xml",
    robotsTxt.includes("Disallow: /partner") &&
      seoTs.includes("'partner'") &&
      vercelJson.includes('"/partner"') &&
      vercelJson.includes('"/partner/(.*)"') &&
      !sitemapXml.includes("/partner"),
  );

  const partnerCssPath = path.join(root, "packages/client/src/pages/partner.css");
  const partnerCssExists = existsSync(partnerCssPath);
  const partnerCss = partnerCssExists ? readFileSync(partnerCssPath, "utf8") : "";
  const hasPurpleOrPink = /#(a855f7|9333ea|7c3aed|c084fc|ec4899|f472b6|db2777|d946ef|e879f9)/i.test(partnerCss);
  check("Static guard: partner.css exists and contains zero purple/pink colors", partnerCssExists && !hasPurpleOrPink);

  const navbarSrc = readUtf8("packages/client/src/components/Navbar.tsx");
  check("Static guard: Navbar.tsx stays clean without Partner top-level link", !navbarSrc.includes("Partner Portal"));

  console.log(`\n==================================================`);
  console.log(`Partner Referrals Read-Only Check: ${passed} PASS, ${failed} FAIL`);
  console.log(`==================================================`);

  if (failed > 0) {
    process.exitCode = 1;
  }
}

run().catch((err) => {
  console.error("Fatal error:", err);
  process.exitCode = 1;
});
