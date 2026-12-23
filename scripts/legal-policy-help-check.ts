// Guard with centralized disposable database check before anything else
import "./require-disposable-test-database.ts";

import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
dotenv.config({ path: "packages/server/.env" });

import { randomUUID } from "node:crypto";
import { eq, and } from "drizzle-orm";
import { db } from "../packages/server/src/db/client";
import { policyAcceptances, users } from "../packages/server/src/db/schema";
import { CURRENT_POLICY_VERSIONS, POLICY_NAV_ITEMS, type PolicyType } from "../packages/shared/src/policies";

import { POLICIES } from "../packages/client/src/legal/policyData";
import { FAQ_ITEMS, FAQ_CATEGORIES } from "../packages/client/src/legal/faqData";

let passes = 0;
let failures = 0;

function check(label: string, condition: boolean, detail?: string): void {
  if (condition) {
    passes++;
    console.log(`  PASS  ${label}`);
  } else {
    failures++;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

async function runLegalPolicyHelpSuite(): Promise<void> {
  console.log("\n=======================================================");
  console.log("Derasarium Legal, Policies & Help Center Verification");
  console.log("=======================================================\n");

  // -------------------------------------------------------------------------
  // 1. Shared Policy Versioning & Navigation Manifest
  // -------------------------------------------------------------------------
  console.log("Section 1: Shared Policy Constants & Nav Manifest");

  const expectedPolicyTypes: PolicyType[] = [
    "TERMS",
    "PRIVACY",
    "COOKIES",
    "RULES",
    "WITHDRAWALS",
    "REFUNDS",
    "RESPONSIBLE_PLAY",
    "ELIGIBILITY",
    "FAIR_PLAY",
    "DISPUTES",
    "DATA_RIGHTS",
    "SECURITY",
    "ABOUT",
    "CONTACT",
  ];

  check("All legacy and current policy types retain version identifiers", expectedPolicyTypes.concat("SANDBOX_NOTICE").every((p) => typeof CURRENT_POLICY_VERSIONS[p] === "string" && CURRENT_POLICY_VERSIONS[p].length > 0));
  check("Terms are marked draft pending legal review", CURRENT_POLICY_VERSIONS.TERMS === "draft-1.1");
  check("Privacy is marked draft pending legal and implementation review", CURRENT_POLICY_VERSIONS.PRIVACY === "draft-1.1");
  check("Competition rules are versioned as a product-aligned draft", CURRENT_POLICY_VERSIONS.RULES === "draft-1.1");
  check("Sandbox notice has a current draft version", CURRENT_POLICY_VERSIONS.SANDBOX_NOTICE === "draft-1.1");

  check("POLICY_NAV_ITEMS has 15 mapped product, help, and legal routes", POLICY_NAV_ITEMS.length === 15);
  const categories = new Set(POLICY_NAV_ITEMS.map((item) => item.category));
  check("POLICY_NAV_ITEMS contains DERASARIUM category", categories.has("DERASARIUM"));
  check("POLICY_NAV_ITEMS contains HELP category", categories.has("HELP"));
  check("POLICY_NAV_ITEMS contains LEGAL category", categories.has("LEGAL"));
  check("No obsolete navigation categories remain", !categories.has("PLAY_AND_MONEY" as never) && !categories.has("ACCOUNT_AND_SAFETY" as never));

  // -------------------------------------------------------------------------
  // 2. Client Legal Policy Data Completeness
  // -------------------------------------------------------------------------
  console.log("\nSection 2: Client Legal Policy Texts & Sections");

  const policyDataPath = path.resolve(process.cwd(), "packages/client/src/legal/policyData.ts");
  check("packages/client/src/legal/policyData.ts exists", fs.existsSync(policyDataPath));

  const policyContent = fs.readFileSync(policyDataPath, "utf-8");
  check("Current legal copy documents platform-set prizes and sandbox currency", policyContent.includes("predetermined prize") && policyContent.includes("no real-world value"));
  check("Current legal copy avoids obsolete replay-verification claims", !policyContent.includes("headlessly simulating gameplay input logs") && !policyContent.includes("real-value skill matches"));
  check("Policy content preserves TEST / SANDBOX GEL zero-value notice", policyContent.includes("TEST / SANDBOX GEL") && policyContent.includes("zero real-world value"));
  check("Terms and privacy remain visibly draft content", policyContent.includes("DRAFT_LEGAL_REVIEW") && policyContent.includes("DRAFT_IMPLEMENTATION_REVIEW"));
  const docs = Object.values(POLICIES);
  const publicText = JSON.stringify([docs, FAQ_ITEMS]);
  check("No internal review notes or retired games in public guidance",
    !/Revenue Service|review build|level 3|product-aligned|operator input|Space Blaster|Cyber Hopper|English source/i.test(publicText));
  check("Contact explains chat access and missing verified details",
    /support chat/i.test(JSON.stringify(POLICIES.contact)) && /not yet published/i.test(JSON.stringify(POLICIES.contact)));
  check("Related links and FAQ references resolve", docs.every(doc => doc.relatedSlugs.every(slug =>
    Object.hasOwn(POLICIES, slug) || ['help', 'faq', 'wallet'].includes(slug))) &&
    FAQ_ITEMS.every(item => !item.relatedPolicySlug || Object.hasOwn(POLICIES, item.relatedPolicySlug)));
  check("All document anchors are unique within each page", docs.every(doc =>
    new Set(doc.sections.map(section => section.id)).size === doc.sections.length));
  check("Published draft versions match consent records", docs.every(doc => !doc.type || doc.version === CURRENT_POLICY_VERSIONS[doc.type]));
  check("Knockout draws and refunds are distinct", /replay/i.test(JSON.stringify(POLICIES.rules)) && /refund/i.test(JSON.stringify(POLICIES.rules)));
  check("Privacy explains browser progress and anonymous counts", /browser/i.test(JSON.stringify(POLICIES.privacy)) &&
    /progress/i.test(JSON.stringify(POLICIES.privacy)) && /Do Not Track/.test(JSON.stringify(POLICIES.privacy)));
  check("No editor placeholders are rendered in public policy copy", !/\[(?:REQUIRES|LEGAL REVIEW|OPERATOR INPUT|POLICY DECISION)/i.test(policyContent));
  const internalChecklistPath = path.resolve(process.cwd(), "docs/LEGAL_REVIEW_REQUIRED.md");
  check("Internal content checklist exists outside public page data", fs.existsSync(internalChecklistPath));
  const internalChecklist = fs.readFileSync(internalChecklistPath, "utf-8");
  check("Internal checklist retains missing operator, legal, privacy and filing inputs", ["entity name", "registration or identification number", "support, legal/regulatory and privacy contact", "retention periods", "Revenue Service filing"].every((item) => internalChecklist.toLowerCase().includes(item.toLowerCase())));
  check("Draft legal pages do not invent an effective date", docs.filter(doc => doc.version).every(doc => doc.status !== "INFORMATIONAL" && !/effective (from|on) [0-9]/i.test(JSON.stringify(doc))));
  const requiredPolicySlugs = ["about", "how-it-works", "competition-model", "entry-fees-prizes", "games-and-skill", "coins", "test-gel", "sandbox-notice", "terms", "privacy", "rules", "fair-play", "contact", "legal"];
  for (const slug of requiredPolicySlugs) check(`Policy data defines document for '${slug}'`, policyContent.includes(`slug: '${slug}'`));
  check("Freeroll entry is explicitly labeled FREE", policyContent.includes("Entry Fee: FREE"));
  check("Standard and promotional examples separate entry from prize", policyContent.includes("Entry Fee: TEST ₾5 each") && policyContent.includes("Predetermined Prize: TEST ₾20"));
  check("Policy content only documents Coins and TEST GEL", policyContent.includes("Coins") && policyContent.includes("TEST / SANDBOX GEL"));

  // -------------------------------------------------------------------------
  // 3. Client Help Center FAQ Manifest
  // -------------------------------------------------------------------------
  console.log("\nSection 3: Help Center Categories & FAQ Items");

  const faqDataPath = path.resolve(process.cwd(), "packages/client/src/legal/faqData.ts");
  check("packages/client/src/legal/faqData.ts exists", fs.existsSync(faqDataPath));

  const faqContent = fs.readFileSync(faqDataPath, "utf-8");
  const expectedFaqCategories = ["getting-started", "competitions-and-prizes", "games-and-authority", "coins-and-sandbox", "fair-play", "account-and-privacy", "support-and-help"];

  for (const cat of expectedFaqCategories) {
    check(`FAQ data defines category '${cat}'`, faqContent.includes(`id: '${cat}'`));
  }
  check("FAQ explains virtual balances", /Coins/.test(faqContent) && /TEST GEL/.test(faqContent) && /cash|real money/i.test(faqContent));
  check("Every category is populated and all questions are reachable", FAQ_CATEGORIES.every(c => FAQ_ITEMS.some(i => i.categoryId === c.id)) &&
    FAQ_ITEMS.every(i => FAQ_CATEGORIES.some(c => c.id === i.categoryId)) && new Set(FAQ_ITEMS.map(i => i.id)).size === FAQ_ITEMS.length);

  const appRoutes = fs.readFileSync(path.resolve(process.cwd(), "packages/client/src/App.tsx"), "utf-8");
  for (const slug of requiredPolicySlugs) check(`Application route is registered for '/${slug}'`, appRoutes.includes(`'${slug}'`));
  check("FAQ has a dedicated route", appRoutes.includes("cleanPath === '/faq'"));
  check("Old withdrawal route redirects to sandbox notice", appRoutes.includes("withdrawals: 'sandbox-notice'"));

  const responsiveDocsPath = path.resolve(process.cwd(), "packages/client/src/pages/public-content.css");
  check("Reading-first public content styles exist", fs.existsSync(responsiveDocsPath));
  const responsiveDocs = fs.readFileSync(responsiveDocsPath, "utf-8");
  check("Public content layout has a narrow-screen breakpoint", responsiveDocs.includes("@media (max-width: 760px)"));

  // -------------------------------------------------------------------------
  // 4. Database Policy Acceptances & Consent Records
  // -------------------------------------------------------------------------
  console.log("\nSection 4: Database Policy Acceptances Mechanics");

  const runId = Date.now();
  const testUserId = `usr_policy_test_${runId}`;

  await db.insert(users).values({
    id: testUserId,
    username: `policy_user_${runId}`,
    email: `policy_${runId}@example.com`,
    passwordHash: "dummyhash",
    isEmailVerified: false,
    status: "active",
  });

  // Record consent for Terms and Privacy
  const termsAcceptanceId = `pa_terms_${runId}`;
  const privacyAcceptanceId = `pa_priv_${runId}`;

  await db.insert(policyAcceptances).values([
    {
      id: termsAcceptanceId,
      userId: testUserId,
      policyType: "TERMS",
      policyVersion: CURRENT_POLICY_VERSIONS.TERMS,
      source: "registration",
      ipAddress: "127.0.0.1",
      userAgent: "Mozilla/5.0 Test Runner",
    },
    {
      id: privacyAcceptanceId,
      userId: testUserId,
      policyType: "PRIVACY",
      policyVersion: CURRENT_POLICY_VERSIONS.PRIVACY,
      source: "registration",
      ipAddress: "127.0.0.1",
      userAgent: "Mozilla/5.0 Test Runner",
    },
  ]);

  const persistedAcceptances = await db.query.policyAcceptances.findMany({
    where: eq(policyAcceptances.userId, testUserId),
  });

  check("User has exactly 2 recorded policy acceptances", persistedAcceptances.length === 2);
  const termsRecord = persistedAcceptances.find((a) => a.policyType === "TERMS");
  check("Terms acceptance record has correct version", termsRecord?.policyVersion === CURRENT_POLICY_VERSIONS.TERMS);
  check("Terms acceptance record has registration source", termsRecord?.source === "registration");
  check("Terms acceptance record captures IP address", termsRecord?.ipAddress === "127.0.0.1");

  const privacyRecord = persistedAcceptances.find((a) => a.policyType === "PRIVACY");
  check("Privacy acceptance record has correct version", privacyRecord?.policyVersion === CURRENT_POLICY_VERSIONS.PRIVACY);

  // Subsequent policy acceptance (e.g. user action accepting competition RULES)
  const rulesAcceptanceId = `pa_rules_${runId}`;
  await db.insert(policyAcceptances).values({
    id: rulesAcceptanceId,
    userId: testUserId,
    policyType: "RULES",
    policyVersion: CURRENT_POLICY_VERSIONS.RULES,
    source: "user_action",
    ipAddress: "192.168.1.100",
    userAgent: "Custom Client 1.0",
  });

  const updatedAcceptances = await db.query.policyAcceptances.findMany({
    where: eq(policyAcceptances.userId, testUserId),
  });
  check("User has 3 recorded policy acceptances after competition rules acceptance", updatedAcceptances.length === 3);

  // Foreign key cascade delete test: deleting user cascades and deletes policy acceptances
  await db.delete(users).where(eq(users.id, testUserId));
  const acceptancesAfterUserDelete = await db.query.policyAcceptances.findMany({
    where: eq(policyAcceptances.userId, testUserId),
  });
  check("Cascading delete removes policy acceptances when user is deleted", acceptancesAfterUserDelete.length === 0);

  // -------------------------------------------------------------------------
  // 5. English-Only Policy Copy Integrity (en.json only; no ka/ru files)
  // -------------------------------------------------------------------------
  console.log("\nSection 5: Policy Copy Integrity (English-Only)");

  const enJson = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "packages/client/src/locales/en.json"), "utf-8"));
  check("en.json contains policies.nav keys", typeof enJson.policies?.nav === "object");
  const enKeys = Object.keys(enJson.policies?.nav || {});
  check("en.json policies.nav has expected navigation entries", enKeys.length > 0);
  check("ka.json does not exist (English-only)", !fs.existsSync(path.resolve(process.cwd(), "packages/client/src/locales/ka.json")));
  check("ru.json does not exist (English-only)", !fs.existsSync(path.resolve(process.cwd(), "packages/client/src/locales/ru.json")));

  // -------------------------------------------------------------------------
  // 6. Legal Review Register
  // -------------------------------------------------------------------------
  console.log("\nSection 6: Legal Review Register");

  const registerPath = path.resolve(process.cwd(), "docs/LEGAL_REVIEW_REQUIRED.md");
  check("docs/LEGAL_REVIEW_REQUIRED.md exists", fs.existsSync(registerPath));
  const registerText = fs.readFileSync(registerPath, "utf-8");
  check("LEGAL_REVIEW_REQUIRED.md documents Skill-Gaming Classification", registerText.includes("Skill-Gaming Classification"));
  check("LEGAL_REVIEW_REQUIRED.md documents Minimum Age", registerText.includes("Minimum Age"));
  check("LEGAL_REVIEW_REQUIRED.md documents Geographical Restrictions", registerText.includes("Geographical Restrictions"));
  check("LEGAL_REVIEW_REQUIRED.md documents KYC / AML Thresholds", registerText.includes("KYC / AML Thresholds"));
  check("LEGAL_REVIEW_REQUIRED.md documents Withdrawal Limits", registerText.includes("Withdrawal Limits"));
}

async function main(): Promise<void> {
  try {
    await runLegalPolicyHelpSuite();

    console.log(`\n==================================================`);
    console.log(`Legal Policy & Help Center Check: ${passes} PASS, ${failures} FAIL`);
    console.log(`==================================================\n`);

    if (failures > 0) {
      process.exit(1);
    }
  } catch (err) {
    console.error("Fatal error during legal policy check:", err);
    process.exit(1);
  }
}

main();
