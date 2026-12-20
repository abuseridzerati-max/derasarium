import { type AnyPgColumn, boolean, bigserial, check, doublePrecision, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  username: varchar("username", { length: 32 }).notNull().unique(),
  email: varchar("email", { length: 255 }).unique(),
  passwordHash: text("password_hash").notNull(),
  avatarUrl: text("avatar_url"),
  gamesPlayed: integer("games_played").notNull().default(0),
  gamesWon: integer("games_won").notNull().default(0),
  role: varchar("role", { length: 20 }).notNull().default("user"),
  status: varchar("status", { length: 16 }).notNull().default("active"),
  statusReason: text("status_reason"),
  isEmailVerified: boolean("is_email_verified").notNull().default(false),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  referredByPartnerId: text("referred_by_partner_id").references((): AnyPgColumn => partnerProfiles.id, {
    onDelete: "set null",
  }),
  referredAt: timestamp("referred_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const emailVerificationTokens = pgTable("email_verification_tokens", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const emailVerificationOtps = pgTable(
  "email_verification_otps",
  {
    id: text("id").primaryKey(),
    email: varchar("email", { length: 255 }).notNull(),
    codeHash: text("code_hash").notNull(),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    resendAvailableAt: timestamp("resend_available_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    emailCreatedIdx: index("idx_email_verification_otps_email_created").on(t.email, t.createdAt),
    expiresIdx: index("idx_email_verification_otps_expires").on(t.expiresAt),
    attemptsCheck: check("email_verification_otps_attempts_check", sql`${t.attempts} >= 0`),
    maxAttemptsCheck: check("email_verification_otps_max_attempts_check", sql`${t.maxAttempts} > 0`),
  }),
);

export const passwordResetTokens = pgTable("password_reset_tokens", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const authSessionRevocations = pgTable('auth_session_revocations', {
  sessionId: text('session_id').primaryKey(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, table => [index('auth_session_revocations_expiry').on(table.expiresAt)]);

export const adminLockoutAttempts = pgTable("admin_lockout_attempts", {
  id: text("id").primaryKey(),
  ipAddress: varchar("ip_address", { length: 64 }).notNull().unique(),
  attemptCount: integer("attempt_count").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }).notNull().defaultNow(),
});

export const adminAuditLogs = pgTable("admin_audit_logs", {
  id: text("id").primaryKey(),
  adminUserId: text("admin_user_id")
    .notNull()
    .references(() => users.id),
  action: varchar("action", { length: 64 }).notNull(),
  targetType: varchar("target_type", { length: 32 }).notNull().default("system"),
  targetId: text("target_id"),
  amount: integer("amount"),
  currency: varchar("currency", { length: 16 }),
  reason: text("reason").notNull().default("No reason provided"),
  idempotencyKey: text("idempotency_key").unique(),
  details: jsonb("details"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// Append-only wallet ledger. Balances are SUM(amount) per (userId, currency).
// Never update/delete rows — grant/spend by inserting a new entry.
export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    // "COINS" (free non-monetary virtual points). Stored as text so a new
    // currency is a new value, not a schema migration — see PROGRESS.md.
    currency: varchar("currency", { length: 16 }).notNull(),
    // Signed integer minor units. Positive = credit, negative = debit.
    amount: integer("amount").notNull(),
    reason: varchar("reason", { length: 128 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    userReasonUnique: uniqueIndex("ledger_user_reason_unique").on(t.userId, t.reason),
    userCurrencyIdx: index("ledger_user_currency_idx").on(t.userId, t.currency),
  }),
);

export const friendships = pgTable(
  "friendships",
  {
    id: text("id").primaryKey(),
    requesterId: text("requester_id")
      .notNull()
      .references(() => users.id),
    addresseeId: text("addressee_id")
      .notNull()
      .references(() => users.id),
    // pending | accepted | rejected
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    pairUnique: uniqueIndex("friendships_pair_unique").on(t.requesterId, t.addresseeId),
  }),
);

export const matchesHistory = pgTable(
  "matches_history",
  {
    id: text("id").primaryKey(),
    gameId: text("game_id").notNull(),
    player1Id: text("player1_id").notNull(),
    player2Id: text("player2_id").notNull(),
    winnerId: text("winner_id"),
    currency: varchar("currency", { length: 16 }).notNull().default("COINS"),
    stake: integer("stake").notNull().default(0),
    seed: bigserial("seed", { mode: "number" }).notNull(),
    inputLogP1: jsonb("input_log_p1"),
    inputLogP2: jsonb("input_log_p2"),
    scoreP1: integer("score_p1").notNull().default(0),
    scoreP2: integer("score_p2").notNull().default(0),
    status: varchar("status", { length: 16 }).notNull().default("ACTIVE"),
    statusReason: text("status_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    competitionInstanceId: text("competition_instance_id"),
  },
  (t) => ({
    p1Idx: index("idx_matches_p1").on(t.player1Id),
    p2Idx: index("idx_matches_p2").on(t.player2Id),
    p1CreatedIdIdx: index("idx_matches_p1_created_id").on(t.player1Id, t.createdAt, t.id),
    p2CreatedIdIdx: index("idx_matches_p2_created_id").on(t.player2Id, t.createdAt, t.id),
    inputLogsPruneIdx: index("idx_matches_input_logs_prune")
      .on(t.createdAt, t.id)
      .where(sql`${t.inputLogP1} IS NOT NULL OR ${t.inputLogP2} IS NOT NULL`),
    gameIdx: index("idx_matches_game").on(t.gameId),
    statusIdx: index("idx_matches_status").on(t.status),
    createdAtIdx: index("idx_matches_created").on(t.createdAt),
    compInstanceIdx: index("idx_matches_competition_instance").on(t.competitionInstanceId),
    currencyCheck: check("matches_history_currency_check", sql`${t.currency} in ('COINS', 'GEL')`),
    stakeCheck: check("matches_history_stake_check", sql`${t.stake} >= 0`),
  }),
);

// Database-enforced atomic match settlement record. Primary key is match_id.
// Enforces that a match can produce EXACTLY ONE settlement outcome (PAYOUT | REFUND | VOIDED).
export const matchSettlements = pgTable(
  "match_settlements",
  {
    matchId: text("match_id").primaryKey(),
    status: varchar("status", { length: 16 }).notNull(),
    winnerId: text("winner_id"),
    loserId: text("loser_id"),
    currency: varchar("currency", { length: 16 }).notNull(),
    stake: integer("stake").notNull().default(0),
    winnerPayout: integer("winner_payout").notNull().default(0),
    rakeFee: integer("rake_fee").notNull().default(0),
    settledAt: timestamp("settled_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    matchFk: foreignKey({ columns: [t.matchId], foreignColumns: [matchesHistory.id] }),
    statusCheck: check("match_settlements_status_check", sql`${t.status} in ('PAYOUT', 'REFUND', 'DRAW', 'VOIDED')`),
    currencyCheck: check("match_settlements_currency_check", sql`${t.currency} in ('COINS', 'GEL')`),
    amountCheck: check(
      "match_settlements_amount_check",
      sql`${t.stake} > 0 and ${t.winnerPayout} >= 0 and ${t.rakeFee} >= 0`,
    ),
    payoutShapeCheck: check(
      "match_settlements_payout_shape_check",
      sql`(${t.status} = 'PAYOUT' and ${t.winnerId} is not null and ${t.loserId} is not null) or (${t.status} <> 'PAYOUT' and ${t.winnerId} is null and ${t.loserId} is null and ${t.winnerPayout} = 0 and ${t.rakeFee} = 0)`,
    ),
  }),
);

export const triviaQuestions = pgTable(
  "trivia_questions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    category: varchar("category", { length: 80 }).notNull(),
    difficulty: varchar("difficulty", { length: 20 }),
    question: text("question").notNull(),
    correctAnswer: text("correct_answer").notNull(),
    incorrectAnswers: jsonb("incorrect_answers").notNull(),
  },
  (t) => ({
    catIdIdx: index("idx_trivia_cat_id").on(t.category, t.id),
  }),
);

export const policyAcceptances = pgTable(
  "policy_acceptances",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    policyType: varchar("policy_type", { length: 32 }).notNull(),
    policyVersion: varchar("policy_version", { length: 32 }).notNull(),
    source: varchar("source", { length: 32 }).notNull().default("registration"),
    ipAddress: varchar("ip_address", { length: 64 }),
    userAgent: text("user_agent"),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    userPolicyIdx: index("idx_policy_acceptances_user_type").on(t.userId, t.policyType),
    typeVersionIdx: index("idx_policy_acceptances_type_version").on(t.policyType, t.policyVersion),
  }),
);

// ===========================================================================
// Competition Domain Tables (Phase 1)
// Implements DERASARIUM — FINAL COMPETITION DOMAIN CONTRACT
// ===========================================================================

export const competitionTemplates = pgTable(
  "competition_templates",
  {
    id: varchar("id", { length: 64 }).primaryKey(),
    gameId: text("game_id").notNull(),
    title: varchar("title", { length: 128 }).notNull(),
    format: varchar("format", { length: 32 }).notNull().default("HEAD_TO_HEAD"),
    participantCapacity: integer("participant_capacity").notNull(),
    currency: varchar("currency", { length: 8 }).notNull().default("GEL"),
    entryFeeMinor: integer("entry_fee_minor").notNull(),
    rulesVersion: varchar("rules_version", { length: 32 }).notNull(),
    skillAssessmentVersion: varchar("skill_assessment_version", { length: 32 }).notNull(),
    enabled: boolean("enabled").notNull().default(true),
    jurisdiction: varchar("jurisdiction", { length: 8 }).notNull().default("GE"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    gameIdx: index("idx_comp_templates_game").on(t.gameId),
    enabledIdx: index("idx_comp_templates_enabled").on(t.enabled),
    entryFeeCheck: check("comp_templates_fee_check", sql`${t.entryFeeMinor} >= 0`),
    capacityCheck: check("comp_templates_cap_check", sql`${t.participantCapacity} >= 2`),
  }),
);

export const competitionTemplatePrizes = pgTable(
  "competition_template_prizes",
  {
    id: text("id").primaryKey(),
    templateId: varchar("template_id", { length: 64 })
      .notNull()
      .references(() => competitionTemplates.id),
    placement: integer("placement").notNull(),
    amountMinor: integer("amount_minor").notNull(),
    currency: varchar("currency", { length: 8 }).notNull().default("GEL"),
  },
  (t) => ({
    templatePlaceUnique: uniqueIndex("idx_tmpl_prizes_template_place").on(t.templateId, t.placement),
    amountCheck: check("tmpl_prizes_amount_check", sql`${t.amountMinor} >= 0`),
    placementCheck: check("tmpl_prizes_placement_check", sql`${t.placement} >= 1`),
  }),
);

// CompetitionInstance snapshots all material competition and financial terms
// from its template upon creation so that subsequent template edits never alter
// existing instances.
export const competitionInstances = pgTable(
  "competition_instances",
  {
    id: text("id").primaryKey(),
    templateId: varchar("template_id", { length: 64 })
      .notNull()
      .references(() => competitionTemplates.id),
    gameId: text("game_id").notNull(),
    format: varchar("format", { length: 32 }).notNull(),
    participantCapacity: integer("participant_capacity").notNull(),
    currency: varchar("currency", { length: 8 }).notNull(),
    entryFeeMinor: integer("entry_fee_minor").notNull(),
    rulesVersion: varchar("rules_version", { length: 32 }).notNull(),
    skillAssessmentVersion: varchar("skill_assessment_version", { length: 32 }).notNull(),
    jurisdiction: varchar("jurisdiction", { length: 8 }).notNull(),
    status: varchar("status", { length: 24 }).notNull().default("PENDING_ENTRANTS"),
    currentParticipants: integer("current_participants").notNull().default(0),
    matchId: text("match_id"),
    winnerUserId: text("winner_user_id").references(() => users.id),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    settledAt: timestamp("settled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    templateIdx: index("idx_comp_instances_template").on(t.templateId),
    statusIdx: index("idx_comp_instances_status").on(t.status),
    capacityCheck: check("comp_instances_cap_check", sql`${t.currentParticipants} <= ${t.participantCapacity}`),
    entryFeeCheck: check("comp_instances_fee_check", sql`${t.entryFeeMinor} >= 0`),
  }),
);

export const competitionInstancePrizes = pgTable(
  "competition_instance_prizes",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => competitionInstances.id),
    placement: integer("placement").notNull(),
    amountMinor: integer("amount_minor").notNull(),
    currency: varchar("currency", { length: 8 }).notNull(),
    awardedUserId: text("awarded_user_id").references(() => users.id),
  },
  (t) => ({
    instancePlaceUnique: uniqueIndex("idx_inst_prizes_instance_place").on(t.instanceId, t.placement),
    amountCheck: check("inst_prizes_amount_check", sql`${t.amountMinor} >= 0`),
    placementCheck: check("inst_prizes_placement_check", sql`${t.placement} >= 1`),
  }),
);

export const competitionParticipants = pgTable(
  "competition_participants",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => competitionInstances.id),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    seatIndex: integer("seat_index").notNull(),
    entryFeeMinor: integer("entry_fee_minor").notNull(),
    score: integer("score"),
    rank: integer("rank"),
    prizeWonMinor: integer("prize_won_minor").notNull().default(0),
    status: varchar("status", { length: 16 }).notNull().default("REGISTERED"),
    registeredAt: timestamp("registered_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    instanceUserUnique: uniqueIndex("idx_comp_part_instance_user").on(t.instanceId, t.userId),
    instanceSeatUnique: uniqueIndex("idx_comp_part_instance_seat").on(t.instanceId, t.seatIndex),
    userRegisteredIdx: index("idx_comp_part_user_registered").on(t.userId, t.registeredAt, t.instanceId),
    seatCheck: check("comp_part_seat_check", sql`${t.seatIndex} >= 0`),
    entryFeeCheck: check("comp_part_fee_check", sql`${t.entryFeeMinor} >= 0`),
    prizeWonCheck: check("comp_part_prize_check", sql`${t.prizeWonMinor} >= 0`),
  }),
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type EmailVerificationToken = typeof emailVerificationTokens.$inferSelect;
export type EmailVerificationOtp = typeof emailVerificationOtps.$inferSelect;
export type NewEmailVerificationOtp = typeof emailVerificationOtps.$inferInsert;
export type PasswordResetToken = typeof passwordResetTokens.$inferSelect;
export type LedgerEntry = typeof ledgerEntries.$inferSelect;
export type Friendship = typeof friendships.$inferSelect;
export type MatchHistoryRecord = typeof matchesHistory.$inferSelect;
export type MatchSettlement = typeof matchSettlements.$inferSelect;
export type TriviaQuestion = typeof triviaQuestions.$inferSelect;
export type NewTriviaQuestion = typeof triviaQuestions.$inferInsert;
export type PolicyAcceptance = typeof policyAcceptances.$inferSelect;
export type NewPolicyAcceptance = typeof policyAcceptances.$inferInsert;

export type CompetitionTemplateRecord = typeof competitionTemplates.$inferSelect;
export type NewCompetitionTemplateRecord = typeof competitionTemplates.$inferInsert;
export type CompetitionTemplatePrizeRecord = typeof competitionTemplatePrizes.$inferSelect;
export type NewCompetitionTemplatePrizeRecord = typeof competitionTemplatePrizes.$inferInsert;
export type CompetitionInstanceRecord = typeof competitionInstances.$inferSelect;
export type NewCompetitionInstanceRecord = typeof competitionInstances.$inferInsert;
export type CompetitionInstancePrizeRecord = typeof competitionInstancePrizes.$inferSelect;
export type NewCompetitionInstancePrizeRecord = typeof competitionInstancePrizes.$inferInsert;
export type CompetitionParticipantRecord = typeof competitionParticipants.$inferSelect;
export type NewCompetitionParticipantRecord = typeof competitionParticipants.$inferInsert;

// ===========================================================================
// Sandbox Accounting Domain Tables (Phase 2)
// Implements DERASARIUM — FINAL COMPETITION DOMAIN CONTRACT
// Provides isolated, auditable, balanced accounting for sandbox competition
// entry reservations, captures, releases, prize awards, and refunds.
// ===========================================================================

export const sandboxEntryReservations = pgTable(
  "sandbox_entry_reservations",
  {
    id: varchar("id", { length: 64 }).primaryKey(),
    competitionInstanceId: text("competition_instance_id")
      .notNull()
      .references(() => competitionInstances.id),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    currency: varchar("currency", { length: 3 }).notNull().default("GEL"),
    amountMinor: integer("amount_minor").notNull(),
    status: varchar("status", { length: 24 }).notNull().default("RESERVED"),
    idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
    accountingReferenceId: varchar("accounting_reference_id", { length: 64 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    instanceUserUnique: uniqueIndex("idx_sandbox_res_instance_user").on(t.competitionInstanceId, t.userId),
    idempotencyUnique: uniqueIndex("idx_sandbox_res_idempotency").on(t.idempotencyKey),
    userStatusIdx: index("idx_sandbox_res_user_status").on(t.userId, t.status),
    amountCheck: check("sandbox_res_amount_check", sql`${t.amountMinor} >= 0`),
    statusCheck: check(
      "sandbox_res_status_check",
      sql`${t.status} in ('RESERVED', 'CAPTURED', 'RELEASED', 'REFUNDED')`,
    ),
  }),
);

export const sandboxLedgerEntries = pgTable(
  "sandbox_ledger_entries",
  {
    id: varchar("id", { length: 64 }).primaryKey(),
    accountingReferenceId: varchar("accounting_reference_id", { length: 64 }).notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 128 }),
    competitionInstanceId: text("competition_instance_id").references(() => competitionInstances.id),
    userId: text("user_id").references(() => users.id),
    accountId: varchar("account_id", { length: 64 }).notNull(),
    eventType: varchar("event_type", { length: 32 }).notNull(),
    currency: varchar("currency", { length: 3 }).notNull().default("GEL"),
    amountMinor: integer("amount_minor").notNull(),
    balanceType: varchar("balance_type", { length: 16 }).notNull(),
    description: text("description"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    accountBalanceIdx: index("idx_sandbox_ledger_account").on(t.accountId, t.balanceType),
    refIdx: index("idx_sandbox_ledger_ref").on(t.accountingReferenceId),
    instanceIdx: index("idx_sandbox_ledger_inst").on(t.competitionInstanceId),
    userIdx: index("idx_sandbox_ledger_user").on(t.userId),
    idempotencyUnique: uniqueIndex("idx_sandbox_ledger_idempotency").on(t.idempotencyKey),
    balanceTypeCheck: check(
      "sandbox_ledger_balance_type_check",
      sql`${t.balanceType} in ('AVAILABLE', 'RESERVED', 'CAPTURED', 'SETTLED')`,
    ),
  }),
);

export const sandboxSettlements = pgTable(
  "sandbox_settlements",
  {
    competitionInstanceId: text("competition_instance_id")
      .primaryKey()
      .references(() => competitionInstances.id),
    status: varchar("status", { length: 16 }).notNull(),
    totalEntriesCapturedMinor: integer("total_entries_captured_minor").notNull(),
    totalPrizesAwardedMinor: integer("total_prizes_awarded_minor").notNull(),
    platformMarginMinor: integer("platform_margin_minor").notNull().default(0),
    promotionalSubsidyMinor: integer("promotional_subsidy_minor").notNull().default(0),
    currency: varchar("currency", { length: 3 }).notNull().default("GEL"),
    accountingReferenceId: varchar("accounting_reference_id", { length: 64 }).notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
    settledAt: timestamp("settled_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    idempotencyUnique: uniqueIndex("idx_sandbox_settlements_idempotency").on(t.idempotencyKey),
    statusCheck: check("sandbox_settlements_status_check", sql`${t.status} in ('SETTLED', 'REFUNDED', 'VOIDED')`),
    entriesCheck: check("sandbox_settlements_entries_check", sql`${t.totalEntriesCapturedMinor} >= 0`),
    prizesCheck: check("sandbox_settlements_prizes_check", sql`${t.totalPrizesAwardedMinor} >= 0`),
    marginCheck: check("sandbox_settlements_margin_check", sql`${t.platformMarginMinor} >= 0`),
    subsidyCheck: check("sandbox_settlements_subsidy_check", sql`${t.promotionalSubsidyMinor} >= 0`),
  }),
);

export type SandboxEntryReservationRecord = typeof sandboxEntryReservations.$inferSelect;
export type NewSandboxEntryReservationRecord = typeof sandboxEntryReservations.$inferInsert;
export type SandboxLedgerEntryRecord = typeof sandboxLedgerEntries.$inferSelect;
export type NewSandboxLedgerEntryRecord = typeof sandboxLedgerEntries.$inferInsert;
export type SandboxSettlementRecord = typeof sandboxSettlements.$inferSelect;
export type NewSandboxSettlementRecord = typeof sandboxSettlements.$inferInsert;

// Frozen products and whole-tournament state are separate from individual authority runs.
export const competitionProductConfigs = pgTable('competition_product_configs', {
  gameId:text('game_id').notNull(),revision:integer('revision').notNull(),config:jsonb('config').notNull(),
  active:boolean('active').notNull().default(true),actorId:text('actor_id').notNull(),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>({pk:primaryKey({columns:[t.gameId,t.revision]}),active:uniqueIndex('competition_product_active_config').on(t.gameId).where(sql`${t.active}`),
  revision:check('competition_product_configs_revision_check',sql`${t.revision}>0`),game:check('competition_product_configs_game_id_check',sql`${t.gameId} IN ('space-blaster','cyber-hopper')`)}));
export const competitionSpecialCycles=pgTable('competition_special_cycles',{
  id:text('id').primaryKey(),gameId:text('game_id').notNull(),product:text('product').notNull(),
  opensAt:timestamp('opens_at',{withTimezone:true}).notNull(),cutoffAt:timestamp('cutoff_at',{withTimezone:true}).notNull(),
  startsAt:timestamp('starts_at',{withTimezone:true}).notNull(),endsAt:timestamp('ends_at',{withTimezone:true}).notNull(),timezone:text('timezone').notNull(),terms:jsonb('terms').notNull(),
},t=>({cycle:uniqueIndex('competition_special_cycles_game_id_product_starts_at_key').on(t.gameId,t.product,t.startsAt),
  product:check('competition_special_cycles_product_check',sql`${t.product} IN ('PROMO','GIFT')`),times:check('competition_special_cycles_check',sql`${t.opensAt}<=${t.cutoffAt} AND ${t.cutoffAt}<=${t.startsAt} AND ${t.startsAt}<${t.endsAt}`)}));
export const competitionProducts=pgTable('competition_products',{
  templateId:varchar('template_id',{length:64}).primaryKey().references(()=>competitionTemplates.id),gameId:text('game_id').notNull(),product:text('product').notNull(),terms:jsonb('terms').notNull(),
  cycleId:text('cycle_id').unique().references(()=>competitionSpecialCycles.id),provenance:text('provenance').notNull(),
},t=>({product:check('competition_products_product_check',sql`${t.product} IN ('STANDARD','PROMO','GIFT')`),provenance:check('competition_products_provenance_check',sql`${t.provenance} IN ('SANDBOX','STAGING_MOCK','LIVE')`),
  cycle:check('competition_products_check',sql`(${t.product}='STANDARD' AND ${t.cycleId} IS NULL) OR (${t.product}<>'STANDARD' AND ${t.cycleId} IS NOT NULL)`)}));
export const competitionTournaments=pgTable('competition_tournaments',{
  instanceId:text('instance_id').primaryKey().references(()=>competitionInstances.id),terms:jsonb('terms').notNull(),cycleId:text('cycle_id').unique().references(()=>competitionSpecialCycles.id),
  provenance:text('provenance').notNull(),state:text('state').notNull().default('WAITING'),seed:text('seed'),seededOrder:jsonb('seeded_order'),seedCommitment:text('seed_commitment'),finalRunId:text('final_run_id'),
  winnerUserId:text('winner_user_id').references(()=>users.id),voidReason:text('void_reason'),cancellationActorId:text('cancellation_actor_id').references(()=>users.id),invalidated:boolean('invalidated').notNull().default(false),
  createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),capturedAt:timestamp('captured_at',{withTimezone:true}),completedAt:timestamp('completed_at',{withTimezone:true}),completionProcessedAt:timestamp('completion_processed_at',{withTimezone:true}),
},t=>({provenance:check('competition_tournaments_provenance_check',sql`${t.provenance} IN ('SANDBOX','STAGING_MOCK','LIVE')`),state:check('competition_tournaments_state_check',sql`${t.state} IN ('WAITING','CAPTURING','PLAYING','FINALIZING','SETTLED','REFUNDING','VOIDED','CANCELLED')`),
  seed:check('competition_tournaments_check',sql`(${t.seed} IS NULL AND ${t.seededOrder} IS NULL AND ${t.seedCommitment} IS NULL) OR (${t.seed} IS NOT NULL AND ${t.seededOrder} IS NOT NULL AND ${t.seedCommitment} IS NOT NULL)`)}));
export const competitionBracketMatches=pgTable('competition_bracket_matches',{
  id:text('id').primaryKey(),instanceId:text('instance_id').notNull().references(()=>competitionTournaments.instanceId),round:integer('round').notNull(),position:integer('position').notNull(),
  player1Id:text('player1_id').references(()=>users.id),player2Id:text('player2_id').references(()=>users.id),winnerUserId:text('winner_user_id').references(()=>users.id),state:text('state').notNull(),
  attempt:integer('attempt').notNull().default(0),failures:integer('failures').notNull().default(0),readyDeadline:timestamp('ready_deadline',{withTimezone:true}),completedAt:timestamp('completed_at',{withTimezone:true}),
},t=>({slot:uniqueIndex('competition_bracket_matches_instance_id_round_position_key').on(t.instanceId,t.round,t.position),round:check('competition_bracket_matches_round_check',sql`${t.round} BETWEEN 1 AND 4`),position:check('competition_bracket_matches_position_check',sql`${t.position} BETWEEN 0 AND 7`),
  state:check('competition_bracket_matches_state_check',sql`${t.state} IN ('WAITING','READY','ACTIVE','COMPLETE','VOIDED')`),attempt:check('competition_bracket_matches_attempt_check',sql`${t.attempt}>=0`),failures:check('competition_bracket_matches_failures_check',sql`${t.failures}>=0`),
  players:check('competition_bracket_matches_check',sql`${t.player1Id} IS NULL OR ${t.player2Id} IS NULL OR ${t.player1Id}<>${t.player2Id}`),winner:check('competition_bracket_matches_check1',sql`${t.winnerUserId} IS NULL OR ${t.winnerUserId}=${t.player1Id} OR ${t.winnerUserId}=${t.player2Id}`)}));
export const competitionEntryIntents=pgTable('competition_entry_intents',{
  instanceId:text('instance_id').notNull().references(()=>competitionTournaments.instanceId),userId:text('user_id').notNull().references(()=>users.id),state:text('state').notNull().default('PENDING'),ticketId:text('ticket_id'),
  createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
},t=>({pk:primaryKey({columns:[t.instanceId,t.userId]}),state:check('competition_entry_intents_state_check',sql`${t.state} IN ('PENDING','ACCEPTED','COMPENSATING','REJECTED')`)}));
export const competitionQualificationEvents=pgTable('competition_qualification_events',{
  instanceId:text('instance_id').notNull().references(()=>competitionTournaments.instanceId),userId:text('user_id').notNull().references(()=>users.id),gameId:text('game_id').notNull(),outcome:text('outcome').notNull(),completedAt:timestamp('completed_at',{withTimezone:true}).notNull(),appliedAt:timestamp('applied_at',{withTimezone:true}),
},t=>({pk:primaryKey({columns:[t.instanceId,t.userId]}),outcome:check('competition_qualification_events_outcome_check',sql`${t.outcome} IN ('WIN','LOSS')`)}));
export const competitionQualificationTracks=pgTable('competition_qualification_tracks',{
  userId:text('user_id').notNull().references(()=>users.id),gameId:text('game_id').notNull(),product:text('product').notNull(),progress:integer('progress').notNull().default(0),contributions:jsonb('contributions').notNull().default([]),targetCycleId:text('target_cycle_id').references(()=>competitionSpecialCycles.id),
},t=>({pk:primaryKey({columns:[t.userId,t.gameId,t.product]}),product:check('competition_qualification_tracks_product_check',sql`${t.product} IN ('PROMO','GIFT')`),progress:check('competition_qualification_tracks_progress_check',sql`${t.progress}>=0`)}));
export const competitionQualificationTickets=pgTable('competition_qualification_tickets',{
  id:text('id').primaryKey(),userId:text('user_id').notNull().references(()=>users.id),gameId:text('game_id').notNull(),product:text('product').notNull(),cycleId:text('cycle_id').notNull().references(()=>competitionSpecialCycles.id),state:text('state').notNull(),
  qualifiedAt:timestamp('qualified_at',{withTimezone:true}).notNull(),sourceInstances:jsonb('source_instances').notNull().default([]),consumedAt:timestamp('consumed_at',{withTimezone:true}),consumedInstanceId:text('consumed_instance_id').references(()=>competitionInstances.id),replacedBy:text('replaced_by'),
},t=>({cycle:uniqueIndex('competition_qualification_tickets_user_id_game_id_product_cy_key').on(t.userId,t.gameId,t.product,t.cycleId),
  entitlement:uniqueIndex('qualification_one_entitlement').on(t.userId,t.gameId,t.product).where(sql`${t.state} IN ('AVAILABLE','CONSUMED')`),
  product:check('competition_qualification_tickets_product_check',sql`${t.product} IN ('PROMO','GIFT')`),state:check('competition_qualification_tickets_state_check',sql`${t.state} IN ('AVAILABLE','CONSUMED','EXPIRED','REPLACED','REVOKED')`),
  replacement:foreignKey({columns:[t.replacedBy],foreignColumns:[t.id],name:'competition_qualification_tickets_replaced_by_fkey'})}));

export const competitionAuthorityRuns = pgTable('competition_authority_runs', {
  id: text('id').primaryKey(), instanceId: text('instance_id').notNull().references(() => competitionInstances.id),
  bracketMatchId: text('bracket_match_id').references(() => competitionBracketMatches.id),
  bracketAttempt: integer('bracket_attempt'),
  matchId: text('match_id').notNull().unique().references(() => matchesHistory.id),
  gameId: text('game_id').notNull(), version: text('version').notNull(), seed: integer('seed').notNull(),
  capTicks: integer('cap_ticks').notNull().default(10800),
  ownerId: text('owner_id').notNull(), fence: integer('fence').notNull().default(1),
  leaseUntil: timestamp('lease_until', { withTimezone: true }).notNull(), status: text('status').notNull().default('CREATED'),
  startAt: timestamp('start_at', { withTimezone: true }), deadline: timestamp('deadline', { withTimezone: true }),
  terminalAt: timestamp('terminal_at', { withTimezone: true }), createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => ({
  legacyInstance: uniqueIndex('authority_legacy_instance_unique').on(t.instanceId).where(sql`${t.bracketMatchId} IS NULL`),
  bracketAttempt: uniqueIndex('authority_bracket_attempt_unique').on(t.bracketMatchId,t.bracketAttempt).where(sql`${t.bracketMatchId} IS NOT NULL`),
  bracketLive: uniqueIndex('authority_bracket_live_unique').on(t.bracketMatchId).where(sql`${t.bracketMatchId} IS NOT NULL AND ${t.terminalAt} IS NULL`),
  statusCheck: check('competition_authority_runs_status_check', sql`${t.status} in ('CREATED','READY','ACTIVE','COMPLETED','VOIDED')`),
  capCheck: check('competition_authority_runs_cap_ticks_check', sql`${t.capTicks} > 0`),
}));
export const competitionAuthoritySessions = pgTable('competition_authority_sessions', {
  id: text('id').primaryKey(), runId: text('run_id').notNull().references(() => competitionAuthorityRuns.id),
  userId: text('user_id').notNull().references(() => users.id), controllerId: text('controller_id'),
  epoch: integer('epoch').notNull().default(0), nonceHash: text('nonce_hash'), status: text('status').notNull().default('CREATED'),
  terminalAt: timestamp('terminal_at', { withTimezone: true }),
}, t => ({
  runUser: uniqueIndex('competition_authority_sessions_run_id_user_id_key').on(t.runId, t.userId),
  statusCheck: check('competition_authority_sessions_status_check', sql`${t.status} in ('CREATED','READY','ACTIVE','COMPLETED','FORFEITED','VOIDED','EXPIRED')`),
}));
export const competitionAuthorityResults = pgTable('competition_authority_results', {
  id: text('id').primaryKey(), sessionId: text('session_id').notNull().unique().references(() => competitionAuthoritySessions.id),
  score: integer('score').notNull(), ticks: integer('ticks').notNull(), reason: text('reason').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => ({
  scoreCheck: check('competition_authority_results_score_check', sql`${t.score} >= 0`),
  ticksCheck: check('competition_authority_results_ticks_check', sql`${t.ticks} >= 0`),
}));
export const competitionAuthorityDecisions = pgTable('competition_authority_decisions', {
  runId: text('run_id').primaryKey().references(() => competitionAuthorityRuns.id), kind: text('kind').notNull(),
  winnerUserId: text('winner_user_id').references(() => users.id), reason: text('reason').notNull(),
  resultIds: jsonb('result_ids').notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(), appliedAt: timestamp('applied_at', { withTimezone: true }),
}, t => ({
  kindCheck: check('competition_authority_decisions_kind_check', sql`${t.kind} in ('WIN','DRAW','VOID','FORFEIT')`),
  winnerCheck: check('competition_authority_decisions_check', sql`(${t.kind} in ('WIN','FORFEIT') and ${t.winnerUserId} is not null) or (${t.kind} in ('VOID','DRAW') and ${t.winnerUserId} is null)`),
}));

// ===========================================================================
// In-App Player Support Chat & Admin Support Inbox (Migration 0018)
// ===========================================================================

export const supportThreads = pgTable(
  "support_threads",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    category: varchar("category", { length: 32 }).notNull(),
    subject: varchar("subject", { length: 140 }).notNull(),
    status: varchar("status", { length: 24 }).notNull().default("OPEN"),
    assignedAdminId: text("assigned_admin_id").references(() => users.id, { onDelete: "set null" }),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull().defaultNow(),
    lastMessageBy: varchar("last_message_by", { length: 16 }).notNull().default("PLAYER"),
    playerLastReadAt: timestamp("player_last_read_at", { withTimezone: true }).notNull().defaultNow(),
    staffLastReadAt: timestamp("staff_last_read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (t) => ({
    userUpdatedIdx: index("idx_support_threads_user_updated").on(t.userId, t.updatedAt),
    statusUpdatedIdx: index("idx_support_threads_status_updated").on(t.status, t.updatedAt),
    assignedStatusIdx: index("idx_support_threads_assigned_status").on(t.assignedAdminId, t.status),
    lastMessageIdx: index("idx_support_threads_last_message").on(t.lastMessageAt),
    categoryCheck: check(
      "support_threads_category_check",
      sql`${t.category} in ('ACCOUNT', 'MATCH_ISSUE', 'TOURNAMENT', 'BUG_REPORT', 'COINS_WALLET', 'FAIR_PLAY', 'OTHER')`,
    ),
    subjectCheck: check("support_threads_subject_check", sql`length(trim(${t.subject})) >= 3`),
    statusCheck: check(
      "support_threads_status_check",
      sql`${t.status} in ('OPEN', 'PENDING_PLAYER', 'RESOLVED', 'CLOSED')`,
    ),
    lastMessageByCheck: check(
      "support_threads_last_message_by_check",
      sql`${t.lastMessageBy} in ('PLAYER', 'STAFF')`,
    ),
  }),
);

export const supportMessages = pgTable(
  "support_messages",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id")
      .notNull()
      .references(() => supportThreads.id, { onDelete: "cascade" }),
    senderUserId: text("sender_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    senderRole: varchar("sender_role", { length: 16 }).notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    threadCreatedIdx: index("idx_support_messages_thread_created").on(t.threadId, t.createdAt),
    senderIdx: index("idx_support_messages_sender").on(t.senderUserId),
    senderRoleCheck: check("support_messages_sender_role_check", sql`${t.senderRole} in ('PLAYER', 'STAFF')`),
    bodyCheck: check(
      "support_messages_body_check",
      sql`length(trim(${t.body})) > 0 and length(${t.body}) <= 2000`,
    ),
  }),
);

export type SupportThread = typeof supportThreads.$inferSelect;
export type SupportMessage = typeof supportMessages.$inferSelect;

// ===========================================================================
// Private Player-Created Coins Knockout Tournaments (Migration 0019)
// ===========================================================================

export const privateTournaments = pgTable(
  "private_tournaments",
  {
    id: text("id").primaryKey(),
    inviteCode: varchar("invite_code", { length: 32 }).notNull().unique(),
    creatorUserId: text("creator_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    templateId: varchar("template_id", { length: 64 })
      .notNull()
      .unique()
      .references(() => competitionTemplates.id),
    instanceId: text("instance_id")
      .notNull()
      .unique()
      .references(() => competitionInstances.id),
    gameId: text("game_id").notNull(),
    title: varchar("title", { length: 64 }).notNull(),
    participantCapacity: integer("participant_capacity").notNull(),
    entryFeeCoins: integer("entry_fee_coins").notNull(),
    prizePoolCoins: integer("prize_pool_coins").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    creatorCreatedIdx: index("idx_private_tournaments_creator_created").on(t.creatorUserId, t.createdAt),
    expiresIdx: index("idx_private_tournaments_expires").on(t.expiresAt),
    inviteCodeCheck: check(
      "private_tournaments_invite_code_check",
      sql`${t.inviteCode} ~ '^[A-Za-z0-9_-]{12,32}$'`,
    ),
    titleCheck: check(
      "private_tournaments_title_check",
      sql`length(trim(${t.title})) >= 2 and length(${t.title}) <= 64`,
    ),
    capacityCheck: check(
      "private_tournaments_capacity_check",
      sql`${t.participantCapacity} in (2, 4, 8, 16)`,
    ),
    entryFeeCheck: check(
      "private_tournaments_entry_fee_check",
      sql`${t.entryFeeCoins} >= 0 and ${t.entryFeeCoins} <= 10000`,
    ),
    prizePoolCheck: check(
      "private_tournaments_prize_pool_check",
      sql`${t.prizePoolCoins} = ${t.entryFeeCoins} * ${t.participantCapacity}`,
    ),
    expiresCheck: check(
      "private_tournaments_expires_check",
      sql`${t.expiresAt} > ${t.createdAt}`,
    ),
  }),
);

export type PrivateTournamentRecord = typeof privateTournaments.$inferSelect;
export type NewPrivateTournamentRecord = typeof privateTournaments.$inferInsert;

// ===========================================================================
// Per-Game Glicko-1 Player Ratings & History (Migration 0021)
// ===========================================================================

export const playerGameRatings = pgTable(
  "player_game_ratings",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    gameId: text("game_id").notNull(),
    rating: integer("rating").notNull().default(1200),
    ratingDeviation: doublePrecision("rating_deviation").notNull().default(350),
    peakRating: integer("peak_rating").notNull().default(1200),
    gamesPlayed: integer("games_played").notNull().default(0),
    wins: integer("wins").notNull().default(0),
    losses: integer("losses").notNull().default(0),
    draws: integer("draws").notNull().default(0),
    currentStreak: integer("current_streak").notNull().default(0),
    bestStreak: integer("best_streak").notNull().default(0),
    lastMatchAt: timestamp("last_match_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.userId, t.gameId] }),
    leaderboardIdx: index("idx_player_game_ratings_leaderboard")
      .on(t.gameId, t.rating, t.wins)
      .where(sql`${t.gamesPlayed} >= 1`),
    userIdx: index("idx_player_game_ratings_user").on(t.userId),
    ratingCheck: check("player_game_ratings_rating_check", sql`${t.rating} >= 100 and ${t.rating} <= 3500`),
    rdCheck: check(
      "player_game_ratings_rd_check",
      sql`${t.ratingDeviation} >= 45 and ${t.ratingDeviation} <= 350`,
    ),
    peakCheck: check(
      "player_game_ratings_peak_check",
      sql`${t.peakRating} >= ${t.rating} and ${t.peakRating} <= 3500`,
    ),
    countsCheck: check(
      "player_game_ratings_counts_check",
      sql`${t.gamesPlayed} >= 0 and ${t.wins} >= 0 and ${t.losses} >= 0 and ${t.draws} >= 0 and ${t.gamesPlayed} = ${t.wins} + ${t.losses} + ${t.draws}`,
    ),
    streakCheck: check("player_game_ratings_streak_check", sql`${t.bestStreak} >= 0`),
  }),
);

export const playerRatingEvents = pgTable(
  "player_rating_events",
  {
    id: text("id").primaryKey(),
    matchId: text("match_id")
      .notNull()
      .references(() => matchesHistory.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    opponentId: text("opponent_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    gameId: text("game_id").notNull(),
    source: varchar("source", { length: 24 }).notNull(),
    outcome: varchar("outcome", { length: 12 }).notNull(),
    ratingBefore: integer("rating_before").notNull(),
    ratingAfter: integer("rating_after").notNull(),
    ratingDelta: integer("rating_delta").notNull(),
    rdBefore: doublePrecision("rd_before").notNull(),
    rdAfter: doublePrecision("rd_after").notNull(),
    opponentRatingBefore: integer("opponent_rating_before").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    matchUserUnique: uniqueIndex("uq_player_rating_events_match_user").on(t.matchId, t.userId),
    userGameCreatedIdx: index("idx_player_rating_events_user_game_created").on(
      t.userId,
      t.gameId,
      t.createdAt,
      t.id,
    ),
    matchIdx: index("idx_player_rating_events_match").on(t.matchId),
    sourceCheck: check("player_rating_events_source_check", sql`${t.source} in ('CASUAL_PVP', 'TOURNAMENT')`),
    outcomeCheck: check("player_rating_events_outcome_check", sql`${t.outcome} in ('win', 'loss', 'draw')`),
    ratingRangeCheck: check(
      "player_rating_events_rating_range_check",
      sql`${t.ratingBefore} >= 100 and ${t.ratingBefore} <= 3500 and ${t.ratingAfter} >= 100 and ${t.ratingAfter} <= 3500 and ${t.opponentRatingBefore} >= 100 and ${t.opponentRatingBefore} <= 3500`,
    ),
    deltaCheck: check(
      "player_rating_events_delta_check",
      sql`${t.ratingDelta} = ${t.ratingAfter} - ${t.ratingBefore} and ${t.ratingDelta} >= -200 and ${t.ratingDelta} <= 200`,
    ),
    rdRangeCheck: check(
      "player_rating_events_rd_range_check",
      sql`${t.rdBefore} >= 45 and ${t.rdBefore} <= 350 and ${t.rdAfter} >= 45 and ${t.rdAfter} <= 350`,
    ),
    distinctPlayersCheck: check(
      "player_rating_events_distinct_players_check",
      sql`${t.userId} <> ${t.opponentId}`,
    ),
  }),
);

export type PlayerGameRatingRecord = typeof playerGameRatings.$inferSelect;
export type NewPlayerGameRatingRecord = typeof playerGameRatings.$inferInsert;
export type PlayerRatingEventRecord = typeof playerRatingEvents.$inferSelect;
export type NewPlayerRatingEventRecord = typeof playerRatingEvents.$inferInsert;

export const productEvents = pgTable(
  "product_events",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    eventName: varchar("event_name", { length: 40 }).notNull(),
    gameId: text("game_id"),
    matchId: text("match_id").references(() => matchesHistory.id, { onDelete: "set null" }),
    dedupeKey: varchar("dedupe_key", { length: 160 }),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    eventCreatedIdx: index("idx_product_events_event_created").on(t.eventName, t.createdAt),
    gameEventCreatedIdx: index("idx_product_events_game_event_created").on(t.gameId, t.eventName, t.createdAt),
    userEventCreatedIdx: index("idx_product_events_user_event_created").on(t.userId, t.eventName, t.createdAt),
    gameUserCompletedIdx: index("idx_product_events_game_user_completed")
      .on(t.gameId, t.userId, t.createdAt)
      .where(sql`${t.gameId} is not null and ${t.eventName} = 'match_completed'`),
    dedupeKeyUnique: uniqueIndex("uq_product_events_dedupe_key")
      .on(t.dedupeKey)
      .where(sql`${t.dedupeKey} is not null`),
    eventNameCheck: check(
      "product_events_event_name_check",
      sql`${t.eventName} in ('signup', 'otp_verified', 'first_match_completed', 'match_completed', 'rematch_completed', 'return_activity')`,
    ),
    metadataObjectCheck: check(
      "product_events_metadata_object_check",
      sql`jsonb_typeof(${t.metadata}) = 'object'`,
    ),
  }),
);

export type ProductEventRecord = typeof productEvents.$inferSelect;
export type NewProductEventRecord = typeof productEvents.$inferInsert;

// ===========================================================================
// Partner Referral Attribution, Commission Ledger & Net-10 Statements (Migration 0023)
// ===========================================================================

export const partnerProfiles = pgTable(
  "partner_profiles",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: "cascade" }),
    slug: varchar("slug", { length: 32 }).notNull().unique(),
    promoCode: varchar("promo_code", { length: 24 }).notNull().unique(),
    commissionRateBps: integer("commission_rate_bps").notNull().default(500),
    status: varchar("status", { length: 16 }).notNull().default("ACTIVE"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    statusIdx: index("idx_partner_profiles_status").on(t.status, t.createdAt),
    slugCheck: check("partner_profiles_slug_check", sql`${t.slug} ~ '^[a-z0-9][a-z0-9_-]{2,31}$'`),
    promoCodeCheck: check("partner_profiles_promo_code_check", sql`${t.promoCode} ~ '^[A-Z0-9_-]{3,24}$'`),
    commissionRateCheck: check(
      "partner_profiles_commission_rate_bps_check",
      sql`${t.commissionRateBps} >= 0 and ${t.commissionRateBps} <= 5000`,
    ),
    statusCheck: check("partner_profiles_status_check", sql`${t.status} in ('ACTIVE', 'SUSPENDED')`),
  }),
);

export const partnerCommissionLedger = pgTable(
  "partner_commission_ledger",
  {
    id: text("id").primaryKey(),
    partnerId: text("partner_id")
      .notNull()
      .references(() => partnerProfiles.id, { onDelete: "restrict" }),
    playerUserId: text("player_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tournamentId: text("tournament_id")
      .notNull()
      .references(() => competitionInstances.id, { onDelete: "restrict" }),
    gameId: text("game_id").notNull(),
    periodMonth: varchar("period_month", { length: 7 }).notNull(),
    entryFeeMinor: integer("entry_fee_minor").notNull(),
    grossRakeMinor: integer("gross_rake_minor").notNull(),
    commissionMinor: integer("commission_minor").notNull(),
    fundingSource: varchar("funding_source", { length: 24 }).notNull(),
    status: varchar("status", { length: 24 }).notNull().default("ACCRUING"),
    voidReason: text("void_reason"),
    settledAt: timestamp("settled_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    tournamentPlayerUnique: uniqueIndex("uq_partner_commission_tournament_player").on(
      t.tournamentId,
      t.playerUserId,
    ),
    partnerPeriodIdx: index("idx_partner_commission_partner_period").on(
      t.partnerId,
      t.periodMonth,
      t.settledAt,
    ),
    partnerSettledIdx: index("idx_partner_commission_partner_settled").on(
      t.partnerId,
      t.settledAt,
      t.id,
    ),
    partnerPlayerIdx: index("idx_partner_commission_partner_player").on(t.partnerId, t.playerUserId),
    periodMonthCheck: check(
      "partner_commission_ledger_period_month_check",
      sql`${t.periodMonth} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`,
    ),
    amountsCheck: check(
      "partner_commission_ledger_amounts_check",
      sql`${t.entryFeeMinor} > 0 and ${t.grossRakeMinor} >= 0 and ${t.commissionMinor} >= 0 and ${t.commissionMinor} <= ${t.entryFeeMinor}`,
    ),
    fundingSourceCheck: check(
      "partner_commission_ledger_funding_source_check",
      sql`${t.fundingSource} in ('DEPOSIT_CASH', 'WALLET_WINNINGS')`,
    ),
    statusCheck: check(
      "partner_commission_ledger_status_check",
      sql`${t.status} in ('ACCRUING', 'PENDING_AUDIT', 'VOIDED', 'PAID')`,
    ),
    voidReasonCheck: check(
      "partner_commission_ledger_void_reason_check",
      sql`(${t.status} <> 'VOIDED') or (${t.voidReason} is not null and length(trim(${t.voidReason})) >= 3)`,
    ),
  }),
);

export const partnerMonthlyStatements = pgTable(
  "partner_monthly_statements",
  {
    id: text("id").primaryKey(),
    partnerId: text("partner_id")
      .notNull()
      .references(() => partnerProfiles.id, { onDelete: "restrict" }),
    periodMonth: varchar("period_month", { length: 7 }).notNull(),
    settledEntryFeesMinor: integer("settled_entry_fees_minor").notNull().default(0),
    grossRakeMinor: integer("gross_rake_minor").notNull().default(0),
    accruedCommissionMinor: integer("accrued_commission_minor").notNull().default(0),
    voidedCommissionMinor: integer("voided_commission_minor").notNull().default(0),
    netPayableMinor: integer("net_payable_minor").notNull().default(0),
    auditEndsAt: timestamp("audit_ends_at", { withTimezone: true }).notNull(),
    status: varchar("status", { length: 24 }).notNull().default("ACCRUING"),
    payoutReference: varchar("payout_reference", { length: 128 }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    partnerMonthUnique: uniqueIndex("uq_partner_monthly_statements_partner_month").on(
      t.partnerId,
      t.periodMonth,
    ),
    statusMonthIdx: index("idx_partner_monthly_statements_status_month").on(t.status, t.periodMonth),
    periodMonthCheck: check(
      "partner_monthly_statements_period_month_check",
      sql`${t.periodMonth} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`,
    ),
    amountsCheck: check(
      "partner_monthly_statements_amounts_check",
      sql`${t.settledEntryFeesMinor} >= 0 and ${t.grossRakeMinor} >= 0 and ${t.accruedCommissionMinor} >= 0 and ${t.voidedCommissionMinor} >= 0 and ${t.voidedCommissionMinor} <= ${t.accruedCommissionMinor} and ${t.netPayableMinor} = ${t.accruedCommissionMinor} - ${t.voidedCommissionMinor}`,
    ),
    statusCheck: check(
      "partner_monthly_statements_status_check",
      sql`${t.status} in ('ACCRUING', 'PENDING_AUDIT', 'READY_FOR_PAYOUT', 'PAID')`,
    ),
    paidCheck: check(
      "partner_monthly_statements_paid_check",
      sql`(${t.status} <> 'PAID') or (${t.payoutReference} is not null and length(trim(${t.payoutReference})) >= 3 and ${t.paidAt} is not null)`,
    ),
  }),
);

export type PartnerProfileRecord = typeof partnerProfiles.$inferSelect;
export type NewPartnerProfileRecord = typeof partnerProfiles.$inferInsert;
export type PartnerCommissionLedgerRecord = typeof partnerCommissionLedger.$inferSelect;
export type NewPartnerCommissionLedgerRecord = typeof partnerCommissionLedger.$inferInsert;
export type PartnerMonthlyStatementRecord = typeof partnerMonthlyStatements.$inferSelect;
export type NewPartnerMonthlyStatementRecord = typeof partnerMonthlyStatements.$inferInsert;
