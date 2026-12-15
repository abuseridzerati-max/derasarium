// Read-only (DB-free) unit & static-invariant verification for Slice 3:
// In-App Player Support Chat + Admin Support Inbox.
// Run: npx tsx scripts/support-chat-check.ts

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALL_ADMIN_PERMISSIONS,
  hasPermission,
  isValidSupportCategory,
  isValidSupportStatus,
  ROLE_PERMISSIONS,
  sanitizeSupportBody,
  sanitizeSupportSubject,
  SUPPORT_BODY_MAX_LENGTH,
  SUPPORT_CATEGORIES,
  SUPPORT_MAX_ACTIVE_THREADS,
  SUPPORT_STATUSES,
  SUPPORT_SUBJECT_MAX_LENGTH,
  SUPPORT_SUBJECT_MIN_LENGTH,
  validateSupportBody,
  validateSupportSubject,
} from "@fugluck/shared";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let passed = 0;
let failed = 0;

function check(label: string, condition: boolean, detail?: string): void {
  if (condition) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function readUtf8(rel: string): string {
  return readFileSync(path.join(root, rel), "utf8");
}

console.log("=== Support Chat Read-Only Invariants & Unit Check ===\n");

// 1. Shared constants & domain validation
check("SUPPORT_CATEGORIES includes expected 7 topics", SUPPORT_CATEGORIES.length === 7 && isValidSupportCategory("ACCOUNT") && isValidSupportCategory("TOURNAMENT") && !isValidSupportCategory("INVALID"));
check("SUPPORT_STATUSES covers OPEN, PENDING_PLAYER, RESOLVED, CLOSED", SUPPORT_STATUSES.length === 4 && isValidSupportStatus("OPEN") && isValidSupportStatus("PENDING_PLAYER") && isValidSupportStatus("RESOLVED") && isValidSupportStatus("CLOSED") && !isValidSupportStatus("DELETED"));
check("Support validation bounds match policy", SUPPORT_SUBJECT_MIN_LENGTH === 3 && SUPPORT_SUBJECT_MAX_LENGTH === 120 && SUPPORT_BODY_MAX_LENGTH === 2000 && SUPPORT_MAX_ACTIVE_THREADS === 5);

check("Subject shorter than 3 chars rejected", !validateSupportSubject("ab").valid);
check("Whitespace-only subject rejected", !validateSupportSubject("   \t\n  ").valid);
check("Subject exceeding 120 chars rejected", !validateSupportSubject("x".repeat(121)).valid);
check("Subject sanitization strips control chars and collapses whitespace", sanitizeSupportSubject("Help\u0000\t  with\nmatch") === "Help with match");
const validSubject = validateSupportSubject("  Match disconnect issue  ");
check("Valid subject accepted and trimmed", validSubject.valid && validSubject.value === "Match disconnect issue");

check("Empty body rejected", !validateSupportBody("   \n  ").valid);
check("Body exceeding 2000 chars rejected", !validateSupportBody("a".repeat(2001)).valid);
const xssRaw = "<script>alert('xss')</script>\r\nLine 2\u0000";
const xssSanitized = sanitizeSupportBody(xssRaw);
check("Body sanitization normalizes CRLF, strips NUL, preserves plain-text angle brackets", xssSanitized === "<script>alert('xss')</script>\nLine 2");
check("Valid multi-line body accepted", validateSupportBody("Hello\nNeed help with Coins.").valid);

// 2. RBAC permission matrix
check("ALL_ADMIN_PERMISSIONS includes SUPPORT_VIEW and SUPPORT_MANAGE", ALL_ADMIN_PERMISSIONS.includes("SUPPORT_VIEW") && ALL_ADMIN_PERMISSIONS.includes("SUPPORT_MANAGE"));
for (const role of ["OWNER", "SUPER_ADMIN", "ADMIN", "MODERATOR", "SUPPORT"] as const) {
  check(`Role ${role} has SUPPORT_VIEW and SUPPORT_MANAGE`, hasPermission(role, "SUPPORT_VIEW") && hasPermission(role, "SUPPORT_MANAGE") && hasPermission(role, "support.view") && hasPermission(role, "support.manage"));
}
check("Standard user role lacks SUPPORT_VIEW and SUPPORT_MANAGE", !hasPermission("user", "SUPPORT_VIEW") && !hasPermission("user", "SUPPORT_MANAGE"));
check("SUPPORT still lacks COMPETITIONS_MANAGE, WALLET_GRANT_COINS, and USERS_BAN", !hasPermission("SUPPORT", "COMPETITIONS_MANAGE") && !hasPermission("SUPPORT", "WALLET_GRANT_COINS") && !hasPermission("SUPPORT", "USERS_BAN"));
check("MODERATOR still lacks COMPETITIONS_MANAGE and WALLET_GRANT_COINS", !hasPermission("MODERATOR", "COMPETITIONS_MANAGE") && !hasPermission("MODERATOR", "WALLET_GRANT_COINS"));
check("ROLE_PERMISSIONS.user remains empty", ROLE_PERMISSIONS.user.length === 0);

// 3. Static security & architectural invariants
const competitionsRouteSrc = readUtf8("packages/server/src/routes/competitions.ts");
const templatePermMatches = competitionsRouteSrc.match(/requirePermission\("COMPETITIONS_MANAGE"\)/g) ?? [];
check("All 4 competition template mutation routes enforce requirePermission('COMPETITIONS_MANAGE')", templatePermMatches.length === 4, `found=${templatePermMatches.length}`);

const supportRouteSrc = readUtf8("packages/server/src/routes/support.ts");
check("Player support router enforces requireAuth and Cache-Control: no-store", supportRouteSrc.includes("requireAuth") && supportRouteSrc.includes('"Cache-Control", "no-store"'));
check("Player support router uses distinct advisory lock namespace (1094927181)", /const SUPPORT_LOCK_NAMESPACE = 1094927181;/.test(supportRouteSrc) && !/pg_advisory_xact_lock\s*\(\s*1094927180/.test(supportRouteSrc));
check("Player support mark-read uses GREATEST(now(), last_message_at)", supportRouteSrc.includes("GREATEST(now()"));

const adminSupportRouteSrc = readUtf8("packages/server/src/routes/adminSupport.ts");
check("Admin support router enforces SUPPORT_VIEW, SUPPORT_MANAGE, no-store, FOR UPDATE, and audit logging",
  adminSupportRouteSrc.includes('requirePermission("SUPPORT_VIEW")') &&
  adminSupportRouteSrc.includes('requirePermission("SUPPORT_MANAGE")') &&
  adminSupportRouteSrc.includes('"Cache-Control", "no-store"') &&
  adminSupportRouteSrc.includes("FOR UPDATE") &&
  adminSupportRouteSrc.includes("ADMIN_SUPPORT_REPLY") &&
  adminSupportRouteSrc.includes("ADMIN_SUPPORT_STATUS_CHANGE") &&
  adminSupportRouteSrc.includes("ADMIN_SUPPORT_ASSIGN"));

const adminRouteSrc = readUtf8("packages/server/src/routes/admin.ts");
const ownerGuardIdx = adminRouteSrc.indexOf("adminRouter.use(requireOwnerAdmin);");
const supportMountIdx = adminRouteSrc.indexOf('adminRouter.use("/support", adminSupportRouter);');
check("Admin support router is mounted below requireOwnerAdmin guard", ownerGuardIdx > 0 && supportMountIdx > ownerGuardIdx);

// 4. Client UI, DESIGN.md & English-only invariants
const navbarSrc = readUtf8("packages/client/src/components/Navbar.tsx");
check("Minimal 64px Navbar remains untouched (no support link injected)", !/supportChat|SupportChat|openDrawer|Support Inbox/i.test(navbarSrc));

const appSrc = readUtf8("packages/client/src/App.tsx");
check("App hides SupportChatDrawer during active matches, admin, auth/invite routes, and fullscreen tournaments",
  appSrc.includes("<SupportChatDrawer") &&
  appSrc.includes("Boolean(activeGame)") &&
  appSrc.includes("view.startsWith('game:')") &&
  appSrc.includes("view === 'admin'") &&
  appSrc.includes("competitionFullscreenActive"));

const drawerSrc = readUtf8("packages/client/src/support/SupportChatDrawer.tsx");
const adminInboxSrc = readUtf8("packages/client/src/admin/AdminSupportInboxView.tsx");
const drawerCss = readUtf8("packages/client/src/support/supportChat.css");
const adminCss = readUtf8("packages/client/src/admin/adminConsole.css");

check("Support UI renders plain text only (zero dangerouslySetInnerHTML)", !drawerSrc.includes("dangerouslySetInnerHTML") && !adminInboxSrc.includes("dangerouslySetInnerHTML"));
const forbiddenAccentRe = /#(?:a855f7|9333ea|7c3aed|ec4899|db2777|f472b6|c084fc|e879f9|d946ef)/i;
check("Support CSS contains zero purple/pink accents", !forbiddenAccentRe.test(drawerCss) && !forbiddenAccentRe.test(adminCss));
check("Support drawer CSS honors prefers-reduced-motion", drawerCss.includes("prefers-reduced-motion: reduce"));

const enJson = JSON.parse(readUtf8("packages/client/src/locales/en.json")) as { support?: Record<string, unknown> };
check("en.json defines support copy including all 7 categories and 4 statuses",
  Boolean(enJson.support) &&
  SUPPORT_CATEGORIES.every((c) => typeof (enJson.support?.categories as Record<string, unknown>)?.[c] === "string") &&
  SUPPORT_STATUSES.every((s) => typeof (enJson.support?.statuses as Record<string, unknown>)?.[s] === "string"));

console.log(`\nSupport chat read-only check: ${passed} PASS, ${failed} FAIL`);
if (failed > 0) process.exit(1);
