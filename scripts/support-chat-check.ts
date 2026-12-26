// Read-only (DB-free) unit & static-invariant verification for Live Support Chat
// (Player live chat widget + Admin real-time Support Chat console).
// Run: npx tsx scripts/support-chat-check.ts

import { createUnreadRequests } from "../packages/client/src/support/unreadRequests";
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
  SUPPORT_DEFAULT_CATEGORY,
  SUPPORT_DEFAULT_CHAT_SUBJECT,
  SUPPORT_MAX_ACTIVE_THREADS,
  SUPPORT_STATUSES,
  SUPPORT_SUBJECT_MAX_LENGTH,
  SUPPORT_SUBJECT_MIN_LENGTH,
  validateSupportBody,
  validateSupportSubject,
} from "@derasarium/shared";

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

// 1. Shared chat constants & domain validation
check(
  "Shared exports SUPPORT_DEFAULT_CHAT_SUBJECT === 'Support Chat' and SUPPORT_DEFAULT_CATEGORY === 'OTHER'",
  SUPPORT_DEFAULT_CHAT_SUBJECT === "Support Chat" && SUPPORT_DEFAULT_CATEGORY === "OTHER",
  `subject=${String(SUPPORT_DEFAULT_CHAT_SUBJECT)}, category=${String(SUPPORT_DEFAULT_CATEGORY)}`,
);
check(
  "SUPPORT_CATEGORIES includes expected 7 topics",
  SUPPORT_CATEGORIES.length === 7 &&
    isValidSupportCategory("ACCOUNT") &&
    isValidSupportCategory("TOURNAMENT") &&
    !isValidSupportCategory("INVALID"),
);
check(
  "SUPPORT_STATUSES covers OPEN, PENDING_PLAYER, RESOLVED, CLOSED",
  SUPPORT_STATUSES.length === 4 &&
    isValidSupportStatus("OPEN") &&
    isValidSupportStatus("PENDING_PLAYER") &&
    isValidSupportStatus("RESOLVED") &&
    isValidSupportStatus("CLOSED") &&
    !isValidSupportStatus("DELETED"),
);
check(
  "Support validation bounds match policy",
  SUPPORT_SUBJECT_MIN_LENGTH === 3 &&
    SUPPORT_SUBJECT_MAX_LENGTH === 120 &&
    SUPPORT_BODY_MAX_LENGTH === 2000 &&
    SUPPORT_MAX_ACTIVE_THREADS === 5,
);

check("Subject shorter than 3 chars rejected", !validateSupportSubject("ab").valid);
check("Whitespace-only subject rejected", !validateSupportSubject("   \t\n  ").valid);
check("Subject exceeding 120 chars rejected", !validateSupportSubject("x".repeat(121)).valid);
check(
  "Subject sanitization strips control chars and collapses whitespace",
  sanitizeSupportSubject("Help\u0000\t  with\nmatch") === "Help with match",
);
const validSubject = validateSupportSubject("  Match disconnect issue  ");
check("Valid subject accepted and trimmed", validSubject.valid && validSubject.value === "Match disconnect issue");

check("Empty body rejected", !validateSupportBody("   \n  ").valid);
check("Body exceeding 2000 chars rejected", !validateSupportBody("a".repeat(2001)).valid);
const xssRaw = "<script>alert('xss')</script>\r\nLine 2\u0000";
const xssSanitized = sanitizeSupportBody(xssRaw);
check(
  "Body sanitization normalizes CRLF, strips NUL, preserves plain-text angle brackets",
  xssSanitized === "<script>alert('xss')</script>\nLine 2",
);
check("Valid multi-line body accepted", validateSupportBody("Hello\nNeed help with Coins.").valid);

// 2. RBAC permission matrix (static invariant guards)
check(
  "ALL_ADMIN_PERMISSIONS includes SUPPORT_VIEW and SUPPORT_MANAGE",
  ALL_ADMIN_PERMISSIONS.includes("SUPPORT_VIEW") && ALL_ADMIN_PERMISSIONS.includes("SUPPORT_MANAGE"),
);
for (const role of ["OWNER", "SUPER_ADMIN", "ADMIN", "MODERATOR", "SUPPORT"] as const) {
  check(
    `Role ${role} has SUPPORT_VIEW and SUPPORT_MANAGE`,
    hasPermission(role, "SUPPORT_VIEW") &&
      hasPermission(role, "SUPPORT_MANAGE") &&
      hasPermission(role, "support.view") &&
      hasPermission(role, "support.manage"),
  );
}
check(
  "Standard user role lacks SUPPORT_VIEW and SUPPORT_MANAGE",
  !hasPermission("user", "SUPPORT_VIEW") && !hasPermission("user", "SUPPORT_MANAGE"),
);
check(
  "SUPPORT still lacks COMPETITIONS_MANAGE, WALLET_GRANT_COINS, and USERS_BAN",
  !hasPermission("SUPPORT", "COMPETITIONS_MANAGE") &&
    !hasPermission("SUPPORT", "WALLET_GRANT_COINS") &&
    !hasPermission("SUPPORT", "USERS_BAN"),
);
check(
  "MODERATOR still lacks COMPETITIONS_MANAGE and WALLET_GRANT_COINS",
  !hasPermission("MODERATOR", "COMPETITIONS_MANAGE") && !hasPermission("MODERATOR", "WALLET_GRANT_COINS"),
);
check("ROLE_PERMISSIONS.user remains empty", ROLE_PERMISSIONS.user.length === 0);

// 3. Server static security & live-chat architecture invariants
const competitionsRouteSrc = readUtf8("packages/server/src/routes/competitions.ts");
const templatePermMatches = readUtf8("packages/server/src/routes/adminCompetitions.ts").match(/requirePermission\("COMPETITIONS_MANAGE"\)/g) ?? [];
check(
  "All 4 competition template mutation routes enforce requirePermission('COMPETITIONS_MANAGE')",
  templatePermMatches.length === 4 && !/competitionsRouter\.(?:post|put|patch|delete)\(\s*["']\/templates/.test(competitionsRouteSrc),
  `found=${templatePermMatches.length}`,
);

const supportRouteSrc = readUtf8("packages/server/src/routes/support.ts");
check(
  "Player support router defines chat-first /chat, /chat/messages, /chat/read endpoints",
  supportRouteSrc.includes('"/chat"') &&
    supportRouteSrc.includes('"/chat/messages"') &&
    supportRouteSrc.includes('"/chat/read"'),
);
check(
  "Player support router enforces requireAuth and Cache-Control: no-store",
  supportRouteSrc.includes("requireAuth") && supportRouteSrc.includes('"Cache-Control", "no-store"'),
);
check(
  "Player support router uses distinct advisory lock namespace (1094927181)",
  /const SUPPORT_LOCK_NAMESPACE = 1094927181;/.test(supportRouteSrc) &&
    !/pg_advisory_xact_lock\s*\(\s*1094927180/.test(supportRouteSrc),
);
check("Player support mark-read uses GREATEST(now(), last_message_at)", supportRouteSrc.includes("GREATEST(now()"));

const realtimeSrc = readUtf8("packages/server/src/support/realtime.ts");
check(
  "Support realtime mounts /admin-support namespace gated by ADMIN_SESSION_COOKIE_NAME, admin purpose, SUPPORT_VIEW, and trackSessionSocket",
  realtimeSrc.includes('"/admin-support"') &&
    realtimeSrc.includes("ADMIN_SESSION_COOKIE_NAME") &&
    realtimeSrc.includes('sessionPurpose !== "admin"') &&
    realtimeSrc.includes('hasPermission(user.role, "SUPPORT_VIEW")') &&
    realtimeSrc.includes("trackSessionSocket") &&
    realtimeSrc.includes("support:typing"),
);

const adminSupportRouteSrc = readUtf8("packages/server/src/routes/adminSupport.ts");
check(
  "Admin support router supports status=ACTIVE, returns activeCount, and enforces SUPPORT_VIEW, SUPPORT_MANAGE, no-store, FOR UPDATE, and audit logging",
  adminSupportRouteSrc.includes('status === "ACTIVE"') &&
    adminSupportRouteSrc.includes("activeCount") &&
    adminSupportRouteSrc.includes('requirePermission("SUPPORT_VIEW")') &&
    adminSupportRouteSrc.includes('requirePermission("SUPPORT_MANAGE")') &&
    adminSupportRouteSrc.includes('"Cache-Control", "no-store"') &&
    adminSupportRouteSrc.includes("FOR UPDATE") &&
    adminSupportRouteSrc.includes("ADMIN_SUPPORT_REPLY") &&
    adminSupportRouteSrc.includes("ADMIN_SUPPORT_STATUS_CHANGE") &&
    adminSupportRouteSrc.includes("ADMIN_SUPPORT_ASSIGN") &&
    adminSupportRouteSrc.includes("emitSupportUpdateToStaff"),
);

const adminRouteSrc = readUtf8("packages/server/src/routes/admin.ts");
const ownerGuardIdx = adminRouteSrc.indexOf("adminRouter.use(requireOwnerAdmin);");
const supportMountIdx = adminRouteSrc.indexOf('adminRouter.use("/support", adminSupportRouter);');
check("Admin support router is mounted below requireOwnerAdmin guard", ownerGuardIdx > 0 && supportMountIdx > ownerGuardIdx);

// 4. Client UI, DESIGN.md & English-only invariants
const navbarSrc = readUtf8("packages/client/src/components/Navbar.tsx");
check(
  "Minimal 64px Navbar remains untouched (no support link injected)",
  !/supportChat|SupportChat|openDrawer|Support Inbox/i.test(navbarSrc),
);

const appSrc = readUtf8("packages/client/src/App.tsx");
check(
  "App hides SupportChatDrawer during active matches, admin, auth/invite routes, and fullscreen tournaments",
  appSrc.includes("<SupportChatDrawer") &&
    appSrc.includes("Boolean(activeGame)") &&
    appSrc.includes("view.startsWith('game:')") &&
    appSrc.includes("view === 'admin'") &&
    appSrc.includes("competitionFullscreenActive"),
);

const drawerSrc = readUtf8("packages/client/src/support/SupportChatDrawer.tsx");
const adminInboxSrc = readUtf8("packages/client/src/admin/AdminSupportInboxView.tsx");
const adminPageSrc = readUtf8("packages/client/src/admin/AdminConsolePage.tsx");
const drawerCss = readUtf8("packages/client/src/support/supportChat.css");
const adminCss = readUtf8("packages/client/src/admin/adminConsole.css");

check(
  "Player SupportChatDrawer uses direct /api/support/chat endpoints and removes all mailbox UI",
  drawerSrc.includes("/api/support/chat") &&
    drawerSrc.includes("/api/support/chat/messages") &&
    drawerSrc.includes("/api/support/chat/read") &&
    !drawerSrc.includes("newRequestBtn") &&
    !drawerSrc.includes("SUPPORT_MAX_ACTIVE_THREADS") &&
    !drawerSrc.includes("support-subject") &&
    !drawerSrc.includes("/api/support/threads"),
);
check(
  "Player SupportChatDrawer supports Enter-to-send (Shift+Enter newline)",
  drawerSrc.includes("e.key === 'Enter'") && drawerSrc.includes("!e.shiftKey"),
);
check(
  "AdminSupportInboxView connects to /admin-support namespace and defaults to ACTIVE filter",
  adminInboxSrc.includes("/admin-support") &&
    adminInboxSrc.includes("useState<'ACTIVE' | 'RESOLVED' | 'ALL'>('ACTIVE')") &&
    adminInboxSrc.includes("e.key === 'Enter'"),
);
check(
  "Command Center routes to the support inbox and queries status=ACTIVE",
  adminPageSrc.includes("Customer support") &&
    !adminPageSrc.includes("Support Inbox") &&
    adminPageSrc.includes("/api/admin/support/threads?status=ACTIVE&limit=1"),
);
check(
  "Support UI renders plain text only (zero dangerouslySetInnerHTML)",
  !drawerSrc.includes("dangerouslySetInnerHTML") && !adminInboxSrc.includes("dangerouslySetInnerHTML"),
);
const forbiddenAccentRe = /#(?:a855f7|9333ea|7c3aed|ec4899|db2777|f472b6|c084fc|e879f9|d946ef)/i;
check(
  "Support CSS contains zero purple/pink accents",
  !forbiddenAccentRe.test(drawerCss) && !forbiddenAccentRe.test(adminCss),
);
check(
  "Support drawer and admin CSS honor prefers-reduced-motion",
  drawerCss.includes("prefers-reduced-motion: reduce") && adminCss.includes("prefers-reduced-motion: reduce"),
);

const enJson = JSON.parse(readUtf8("packages/client/src/locales/en.json")) as { support?: Record<string, unknown> };
const supportCopyStr = JSON.stringify(enJson.support ?? {});
check(
  "en.json defines live chat support copy including all 7 categories and 4 statuses without mailbox ticket strings",
  Boolean(enJson.support) &&
    SUPPORT_CATEGORIES.every((c) => typeof (enJson.support?.categories as Record<string, unknown>)?.[c] === "string") &&
    SUPPORT_STATUSES.every((s) => typeof (enJson.support?.statuses as Record<string, unknown>)?.[s] === "string") &&
    !supportCopyStr.includes("New Request") &&
    !supportCopyStr.includes("active threads") &&
    !supportCopyStr.includes("support threads"),
);

async function verifySupportLifetime() {
  const counts: number[] = [];
  const apply = (count: number) => { counts.push(count); };
  const first = createUnreadRequests();
  const deactivate = first.activate();
  let resolveOld!: (value: number) => void;
  const old = first.run(signal => new Promise<number>(resolve => {
    resolveOld = value => {
      check("Changing accounts aborts an in-flight unread request", signal.aborted);
      resolve(value);
    };
  }), apply);
  deactivate();
  const second = createUnreadRequests();
  const stop = second.activate();
  await second.run(async () => 8, apply);
  resolveOld(6);
  await old;
  await first.run(async () => 7, apply);
  check("Late responses and callbacks cannot replace the next account's count", counts.join() === "8");
  const superseded = second.run(async () => 9, apply);
  second.cancel();
  await superseded;
  check("A read receipt invalidates even a buffered unread response", counts.join() === "8");
  stop();
  const submit = drawerSrc.slice(drawerSrc.indexOf("const submitMessage ="), drawerSrc.indexOf("function handleFormSubmit"));
  check("Chat sends remain independent of the drawer visibility signal",
    submit.includes("/api/support/chat/messages") && submit.includes("const signal = sendSignalRef.current") &&
    /sendSignalRef\.current = controller\.signal\s+return \(\) => controller\.abort\(\)\s+\}, \[\]\)/.test(drawerSrc) &&
    /method: 'POST',\s+signal,/.test(submit) && submit.includes("sendPendingRef.current = true") &&
    submit.includes("signal.aborted") && submit.includes("setDraft('')"));
  check("Reopening chat cannot reset a pending send",
    !drawerSrc.slice(0, drawerSrc.indexOf("const submitMessage =")).includes("setSending(false)") &&
    submit.includes("setSending(true)") && submit.includes("setSending(false)"));
  check("Drawer checks request lifetime before sending a follow-up read",
    /await apiFetch<SupportChatDetail>[\s\S]*?if \(signal.aborted\) return[\s\S]*?void markRead\(signal\)/.test(drawerSrc) &&
    drawerSrc.includes("controller.abort()"));
}

verifySupportLifetime().then(() => {
  console.log("\nSupport chat read-only check: " + passed + " PASS, " + failed + " FAIL");
  if (failed > 0) process.exitCode = 1;
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
