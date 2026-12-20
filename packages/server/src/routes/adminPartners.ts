import { Router } from "express";
import { requirePermission } from "../auth/permissions";
import {
  getAdminPartnersOverview,
  markPartnerStatementPaid,
  upsertAdminPartnerProfile,
  voidPartnerCommissionEntry,
} from "../partners/partnerService";
import { logger } from "../utils/safeLogger";

export const adminPartnersRouter = Router();

adminPartnersRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

/**
 * GET /api/admin/partners
 * Lists partner profiles with cohort stats, monthly Net-10 statements, ledger rows, and non-blocking H2H alerts.
 */
adminPartnersRouter.get("/", requirePermission("PARTNERS_VIEW"), async (req, res) => {
  try {
    const partnerId = typeof req.query.partnerId === "string" ? req.query.partnerId.trim() || undefined : undefined;
    const periodMonth = typeof req.query.periodMonth === "string" ? req.query.periodMonth.trim() || undefined : undefined;
    const status = typeof req.query.status === "string" ? req.query.status.trim() || undefined : undefined;
    const overview = await getAdminPartnersOverview({ partnerId, periodMonth, status });
    res.json(overview);
  } catch (err) {
    logger.error("[admin/partners] Failed to load partners overview:", err);
    res.status(500).json({ error: "Failed to load partner management overview." });
  }
});

/**
 * POST /api/admin/partners
 * Creates or updates a partner profile mapped 1:1 to a users account.
 */
adminPartnersRouter.post("/", requirePermission("PARTNERS_MANAGE"), async (req, res) => {
  try {
    const { userId, identifier, email, username, slug, promoCode, commissionRateBps, status, reason } = req.body ?? {};
    const resolvedIdentifier =
      typeof identifier === "string" && identifier.trim()
        ? identifier.trim()
        : typeof email === "string" && email.trim()
          ? email.trim()
          : typeof username === "string" && username.trim()
            ? username.trim()
            : undefined;

    const result = await upsertAdminPartnerProfile({
      adminUserId: req.userId!,
      userId: typeof userId === "string" ? userId.trim() || undefined : undefined,
      identifier: resolvedIdentifier,
      slug,
      promoCode,
      commissionRateBps: commissionRateBps === undefined || commissionRateBps === "" ? undefined : Number(commissionRateBps),
      status,
      reason: typeof reason === "string" && reason.trim() ? reason : "Partner profile update via Admin Console",
    });

    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    res.status(result.created ? 201 : 200).json({
      created: result.created,
      partner: result.partner,
    });
  } catch (err) {
    logger.error("[admin/partners] Failed to upsert partner profile:", err);
    res.status(500).json({ error: "Failed to save partner profile." });
  }
});

/**
 * POST /api/admin/partners/ledger/:entryId/void
 * Voids an individual commission ledger entry during Net-10 review and recalculates the monthly statement.
 */
adminPartnersRouter.post("/ledger/:entryId/void", requirePermission("PARTNERS_MANAGE"), async (req, res) => {
  try {
    const entryId = String(req.params.entryId ?? "").trim();
    const { reason } = req.body ?? {};
    if (!entryId) {
      res.status(400).json({ error: "Commission entry ID is required." });
      return;
    }

    const result = await voidPartnerCommissionEntry({
      adminUserId: req.userId!,
      entryId,
      reason,
    });

    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    res.json({
      success: true,
      entry: result.entry,
      statement: result.statement,
    });
  } catch (err) {
    logger.error("[admin/partners] Failed to void commission entry:", err);
    res.status(500).json({ error: "Failed to void commission entry." });
  }
});

/**
 * POST /api/admin/partners/statements/:statementId/mark-paid
 * Marks a READY_FOR_PAYOUT monthly statement as PAID with payoutReference and timestamp.
 */
adminPartnersRouter.post("/statements/:statementId/mark-paid", requirePermission("PARTNERS_MANAGE"), async (req, res) => {
  try {
    const statementId = String(req.params.statementId ?? "").trim();
    const { payoutReference, reason } = req.body ?? {};
    if (!statementId) {
      res.status(400).json({ error: "Monthly statement ID is required." });
      return;
    }

    const result = await markPartnerStatementPaid({
      adminUserId: req.userId!,
      statementId,
      payoutReference,
      reason,
    });

    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    res.json({
      success: true,
      statement: result.statement,
    });
  } catch (err) {
    logger.error("[admin/partners] Failed to mark statement paid:", err);
    res.status(500).json({ error: "Failed to mark statement paid." });
  }
});
