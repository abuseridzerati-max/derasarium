export const SUPPORT_CATEGORIES = [
  "ACCOUNT",
  "MATCH_ISSUE",
  "TOURNAMENT",
  "BUG_REPORT",
  "COINS_WALLET",
  "FAIR_PLAY",
  "OTHER",
] as const;

export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];

export const SUPPORT_STATUSES = [
  "OPEN",
  "PENDING_PLAYER",
  "RESOLVED",
  "CLOSED",
] as const;

export type SupportStatus = (typeof SUPPORT_STATUSES)[number];

export const SUPPORT_ACTIVE_STATUSES: readonly SupportStatus[] = [
  "OPEN",
  "PENDING_PLAYER",
] as const;

export type SupportSenderRole = "PLAYER" | "STAFF";

export const SUPPORT_DEFAULT_CHAT_SUBJECT = "Support Chat";
export const SUPPORT_DEFAULT_CATEGORY: SupportCategory = "OTHER";

export const SUPPORT_SUBJECT_MIN_LENGTH = 3;
export const SUPPORT_SUBJECT_MAX_LENGTH = 120;
export const SUPPORT_BODY_MIN_LENGTH = 1;
export const SUPPORT_BODY_MAX_LENGTH = 2000;
export const SUPPORT_MAX_ACTIVE_THREADS = 5;

const CONTROL_CHARS_SINGLE_LINE_RE = /[\u0000-\u001F\u007F]/g;
const CONTROL_CHARS_MULTILINE_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function isValidSupportCategory(value: unknown): value is SupportCategory {
  return typeof value === "string" && (SUPPORT_CATEGORIES as readonly string[]).includes(value);
}

export function isValidSupportStatus(value: unknown): value is SupportStatus {
  return typeof value === "string" && (SUPPORT_STATUSES as readonly string[]).includes(value);
}

export function sanitizeSupportSubject(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(CONTROL_CHARS_SINGLE_LINE_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function sanitizeSupportBody(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(CONTROL_CHARS_MULTILINE_RE, "")
    .trim();
}

export type SupportValidationResult =
  | { valid: true; value: string; error?: undefined }
  | { valid: false; error: string; value?: undefined };

export function validateSupportSubject(raw: unknown): SupportValidationResult {
  const value = sanitizeSupportSubject(raw);
  if (value.length < SUPPORT_SUBJECT_MIN_LENGTH) {
    return { valid: false, error: `Subject must be at least ${SUPPORT_SUBJECT_MIN_LENGTH} characters.` };
  }
  if (value.length > SUPPORT_SUBJECT_MAX_LENGTH) {
    return { valid: false, error: `Subject must not exceed ${SUPPORT_SUBJECT_MAX_LENGTH} characters.` };
  }
  return { valid: true, value };
}

export function validateSupportBody(raw: unknown): SupportValidationResult {
  const value = sanitizeSupportBody(raw);
  if (value.length < SUPPORT_BODY_MIN_LENGTH) {
    return { valid: false, error: "Message cannot be empty." };
  }
  if (value.length > SUPPORT_BODY_MAX_LENGTH) {
    return { valid: false, error: `Message must not exceed ${SUPPORT_BODY_MAX_LENGTH} characters.` };
  }
  return { valid: true, value };
}

export type SupportMessageItem = {
  id: string;
  threadId: string;
  senderUserId: string;
  senderUsername: string | null;
  senderRole: SupportSenderRole;
  body: string;
  createdAt: string;
};

export type SupportThreadSummary = {
  id: string;
  category: SupportCategory;
  subject: string;
  status: SupportStatus;
  lastMessageAt: string;
  lastMessageBy: SupportSenderRole;
  lastMessagePreview: string | null;
  unreadCount: number;
  playerLastReadAt: string;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
};

export type SupportThreadDetail = {
  thread: SupportThreadSummary;
  messages: SupportMessageItem[];
};

export type SupportUnreadSummary = {
  unreadCount: number;
  unreadThreadsCount: number;
  activeThreadsCount: number;
};

export type AdminSupportStaffOption = {
  id: string;
  username: string;
  role: string;
};

export type AdminSupportThreadSummary = {
  priority?: 'Low' | 'Normal' | 'High' | 'Urgent';
  id: string;
  userId: string;
  playerUsername: string;
  playerEmail: string | null;
  playerStatus: string;
  category: SupportCategory;
  subject: string;
  status: SupportStatus;
  assignedAdminId: string | null;
  assignedAdminUsername: string | null;
  lastMessageAt: string;
  lastMessageBy: SupportSenderRole;
  lastMessagePreview: string | null;
  unreadForStaffCount: number;
  messageCount: number;
  staffLastReadAt: string | null;
  playerLastReadAt: string;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
};

export type AdminSupportPlayerContext = {
  id: string;
  username: string;
  email: string | null;
  role: string;
  status: string;
  isEmailVerified: boolean;
  coinsBalance: number | null;
  gamesPlayed: number;
  gamesWon: number;
  openThreadsCount: number;
  createdAt: string;
};

export type AdminSupportThreadDetail = {
  thread: AdminSupportThreadSummary;
  player: AdminSupportPlayerContext;
  messages: SupportMessageItem[];
};

export type SupportChatConversation = {
  id: string;
  category: SupportCategory;
  subject: string;
  status: SupportStatus;
  lastMessageAt: string;
  lastMessageBy: SupportSenderRole;
  unreadCount: number;
  playerLastReadAt: string;
  staffLastReadAt: string | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
};

export type SupportChatDetail = {
  conversation: SupportChatConversation | null;
  messages: SupportMessageItem[];
};

export type SupportChatMessageResponse = {
  conversation: SupportChatConversation;
  message: SupportMessageItem;
};

export type SupportTypingPayload = {
  threadId?: string;
  isTyping: boolean;
  senderRole?: SupportSenderRole;
  userId?: string;
  username?: string;
};

export type SupportUpdatePayload = {
  threadId: string;
  event: "message" | "status" | "created" | "read" | "assign";
  status: SupportStatus;
  senderRole?: SupportSenderRole;
  updatedAt: string;
  message?: SupportMessageItem;
  playerUserId?: string;
  playerUsername?: string;
  playerLastReadAt?: string;
  staffLastReadAt?: string | null;
};
