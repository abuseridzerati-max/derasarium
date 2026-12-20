import { Router, type NextFunction, type Request, type Response } from "express";
import { attachSession, requireAuth } from "../auth/middleware";
import {
  getActivePartnerByUserId,
  getPartnerDashboardData,
  getPartnerLedgerPage,
  getPartnerPlayersPage,
} from "../partners/partnerService";
import { createRateLimiterMiddleware } from "../utils/rateLimiter";
import { logger } from "../utils/safeLogger";

const partnerLimiter = createRateLimiterMiddleware({
  windowMs: 60 * 1000,
  maxRequests: 60,
  message: "Too many partner portal requests. Please try again shortly.",
});

async function requireActivePartner(req: Request, res: Response, next: NextFunction) {
  if (!req.userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  try {
    const partner = await getActivePartnerByUserId(req.userId);
    if (!partner) {
      res.status(403).json({ error: "Forbidden: Active partner profile required." });
      return;
    }
    next();
  } catch (err) {
    logger.error("[partner] Failed to verify active partner profile:", err);
    res.status(500).json({ error: "Failed to verify partner access." });
  }
}

export const partnerRouter = Router();

partnerRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
partnerRouter.use(partnerLimiter);
partnerRouter.use(attachSession, requireAuth, requireActivePartner);

/**
 * GET /api/partner/dashboard
 * Strictly self-scoped via req.userId. Never accepts a partnerId query param.
 */
partnerRouter.get("/dashboard", async (req, res) => {
  try {
    const data = await getPartnerDashboardData(req.userId!);
    if (!data) {
      res.status(403).json({ error: "Forbidden: Active partner profile required." });
      return;
    }
    res.json(data);
  } catch (err) {
    logger.error("[partner] Failed to load partner dashboard:", err);
    res.status(500).json({ error: "Failed to load partner dashboard." });
  }
});

/**
 * GET /api/partner/players?page=1&limit=20
 * Returns anonymized attached players (masked handles only; zero PII).
 */
partnerRouter.get("/players", async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1);
    const limit = Math.min(50, Math.max(1, Number.parseInt(String(req.query.limit ?? "20"), 10) || 20));
    const data = await getPartnerPlayersPage(req.userId!, page, limit);
    if (!data) {
      res.status(403).json({ error: "Forbidden: Active partner profile required." });
      return;
    }
    res.json(data);
  } catch (err) {
    logger.error("[partner] Failed to load partner players:", err);
    res.status(500).json({ error: "Failed to load attached players." });
  }
});

/**
 * GET /api/partner/ledger?page=1&limit=25&periodMonth=&status=
 * Returns reverse-chronological settled tournament commissions with masked handles only.
 */
partnerRouter.get("/ledger", async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1);
    const limit = Math.min(50, Math.max(1, Number.parseInt(String(req.query.limit ?? "25"), 10) || 25));
    const periodMonth = typeof req.query.periodMonth === "string" ? req.query.periodMonth.trim() : undefined;
    const status = typeof req.query.status === "string" ? req.query.status.trim() : undefined;

    const data = await getPartnerLedgerPage(req.userId!, { page, limit, periodMonth, status });
    if (!data) {
      res.status(403).json({ error: "Forbidden: Active partner profile required." });
      return;
    }
    res.json(data);
  } catch (err) {
    logger.error("[partner] Failed to load partner ledger:", err);
    res.status(500).json({ error: "Failed to load commission ledger." });
  }
});
