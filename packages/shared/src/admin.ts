export type AdminRole = "OWNER" | "SUPER_ADMIN" | "ADMIN" | "MODERATOR" | "SUPPORT" | "partner" | "user";

export type AdminPermission =
  | "USERS_VIEW"
  | "USERS_SUSPEND"
  | "USERS_BAN"
  | "USERS_UNBAN"
  | "MATCHES_VIEW"
  | "MATCHES_VOID"
  | "MATCHES_CANCEL"
  | "MATCHES_FORFEIT"
  | "MATCHES_REFUND"
  | "WALLET_VIEW"
  | "WALLET_GRANT_COINS"
  | "WALLET_GRANT_SANDBOX"
  | "WALLET_REFUND"
  | "WALLET_REVERSE_TRANSACTION"
  | "ADMIN_VIEW_AUDIT"
  | "ADMIN_MANAGE_ADMINS"
  | "COMPETITIONS_VIEW"
  | "COMPETITIONS_MANAGE"
  | "COMPETITIONS_CANCEL"
  | "COMPETITIONS_VOID"
  | "SUPPORT_VIEW"
  | "SUPPORT_MANAGE"
  | "ANALYTICS_VIEW"
  | "PARTNERS_VIEW"
  | "PARTNERS_MANAGE"
  // Canonical lowercase aliases
  | "users.view"
  | "users.suspend"
  | "users.ban"
  | "users.unban"
  | "matches.view"
  | "matches.void"
  | "matches.cancel"
  | "matches.terminate"
  | "matches.force_resolve"
  | "wallet.view"
  | "wallet.grant_coins"
  | "wallet.grant_sandbox"
  | "wallet.refund"
  | "wallet.reverse_transaction"
  | "audit.view"
  | "system.view"
  | "admins.manage"
  | "permissions.manage"
  | "competitions.view"
  | "competitions.manage"
  | "competitions.cancel"
  | "competitions.void"
  | "support.view"
  | "support.manage"
  | "analytics.view"
  | "partners.view"
  | "partners.manage";

export const PERMISSION_ALIAS_MAP: Record<string, AdminPermission> = {
  "users.view": "USERS_VIEW",
  "users.suspend": "USERS_SUSPEND",
  "users.ban": "USERS_BAN",
  "users.unban": "USERS_UNBAN",
  "matches.view": "MATCHES_VIEW",
  "matches.void": "MATCHES_VOID",
  "matches.cancel": "MATCHES_CANCEL",
  "matches.terminate": "MATCHES_VOID",
  "matches.force_resolve": "MATCHES_VOID",
  "wallet.view": "WALLET_VIEW",
  "wallet.grant_coins": "WALLET_GRANT_COINS",
  "wallet.grant_sandbox": "WALLET_GRANT_COINS",
  "WALLET_GRANT_SANDBOX": "WALLET_GRANT_COINS",
  "wallet.refund": "WALLET_REFUND",
  "wallet.reverse_transaction": "WALLET_REVERSE_TRANSACTION",
  "audit.view": "ADMIN_VIEW_AUDIT",
  "system.view": "ADMIN_VIEW_AUDIT",
  "admins.manage": "ADMIN_MANAGE_ADMINS",
  "permissions.manage": "ADMIN_MANAGE_ADMINS",
  "competitions.view": "MATCHES_VIEW",
  "COMPETITIONS_VIEW": "MATCHES_VIEW",
  "competitions.manage": "WALLET_GRANT_COINS",
  "COMPETITIONS_MANAGE": "WALLET_GRANT_COINS",
  "competitions.cancel": "MATCHES_CANCEL",
  "COMPETITIONS_CANCEL": "MATCHES_CANCEL",
  "competitions.void": "MATCHES_VOID",
  "COMPETITIONS_VOID": "MATCHES_VOID",
  "support.view": "SUPPORT_VIEW",
  "support.manage": "SUPPORT_MANAGE",
  "analytics.view": "ANALYTICS_VIEW",
  "partners.view": "PARTNERS_VIEW",
  "partners.manage": "PARTNERS_MANAGE",
};

export const ALL_ADMIN_PERMISSIONS: AdminPermission[] = [
  "USERS_VIEW",
  "USERS_SUSPEND",
  "USERS_BAN",
  "USERS_UNBAN",
  "MATCHES_VIEW",
  "MATCHES_VOID",
  "MATCHES_CANCEL",
  "MATCHES_FORFEIT",
  "MATCHES_REFUND",
  "WALLET_VIEW",
  "WALLET_GRANT_COINS",
  "WALLET_REFUND",
  "WALLET_REVERSE_TRANSACTION",
  "ADMIN_VIEW_AUDIT",
  "ADMIN_MANAGE_ADMINS",
  "SUPPORT_VIEW",
  "SUPPORT_MANAGE",
  "ANALYTICS_VIEW",
  "PARTNERS_VIEW",
  "PARTNERS_MANAGE",
];

export const ROLE_PERMISSIONS: Record<AdminRole, AdminPermission[]> = {
  OWNER: ALL_ADMIN_PERMISSIONS,
  SUPER_ADMIN: ALL_ADMIN_PERMISSIONS,
  ADMIN: ALL_ADMIN_PERMISSIONS.filter((p) => p !== "ADMIN_MANAGE_ADMINS"),
  MODERATOR: [
    "USERS_VIEW",
    "USERS_SUSPEND",
    "MATCHES_VIEW",
    "MATCHES_VOID",
    "MATCHES_CANCEL",
    "MATCHES_FORFEIT",
    "ADMIN_VIEW_AUDIT",
    "SUPPORT_VIEW",
    "SUPPORT_MANAGE",
  ],
  SUPPORT: ["USERS_VIEW", "MATCHES_VIEW", "WALLET_VIEW", "ADMIN_VIEW_AUDIT", "SUPPORT_VIEW", "SUPPORT_MANAGE"],
  partner: [],
  user: [],
};

export function hasPermission(role: string, permission: AdminPermission): boolean {
  const normalizedRole = (role in ROLE_PERMISSIONS ? role : "user") as AdminRole;
  if (normalizedRole === "user" || normalizedRole === "partner") return false;
  if (normalizedRole === "OWNER" || normalizedRole === "SUPER_ADMIN") return true;
  const canonicalPermission = PERMISSION_ALIAS_MAP[permission] ?? permission;
  return ROLE_PERMISSIONS[normalizedRole]?.includes(canonicalPermission) ?? false;
}

/** Staff may only change the role or account status of lower ranks. */
export function canManageAdminAccount(actorRole: string, targetRole: string): boolean {
  const order = ['user', 'partner', 'SUPPORT', 'MODERATOR', 'ADMIN', 'SUPER_ADMIN', 'OWNER']
  return order.indexOf(actorRole) >= 2 && order.includes(targetRole) && order.indexOf(actorRole) > order.indexOf(targetRole)
}
