import type { NextFunction, Request, Response } from "express";
import { SESSION_COOKIE_NAME, verifyAdminProof, verifySessionToken } from "./jwt";
import type { SessionTokenPayload } from './jwt';
import { sessionUser } from './session';
import type { User } from '../db/schema';
import { isStaffAdmin } from './permissions';

declare global {
  namespace Express {
    interface Request {
      userId?: string;
      sessionPayload?: SessionTokenPayload;
      sessionUser?: User;
      sessionRestricted?: boolean;
    }
  }
}

// Attaches req.userId when a valid session cookie is present; never blocks
// the request. Use requireAuth for routes that must reject unauthenticated
// requests outright.
export async function attachSession(req: Request, _res: Response, next: NextFunction) {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  const payload = token ? verifySessionToken(token) : null;
  if (payload?.sessionPurpose === 'user') {
    const user = await sessionUser(payload);
    if (user && user.status !== 'banned' && user.status !== 'suspended') {
      req.userId = user.id; req.sessionPayload = payload; req.sessionUser = user;
    } else if (user) req.sessionRestricted = true;
  }
  next();
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (req.sessionRestricted) { res.status(403).json({ error: 'Account suspended or banned.' }); return; }
  if (!req.userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }

  const { db } = await import("../db/client");
  const { users } = await import("../db/schema");
  const { eq } = await import("drizzle-orm");

  const user = await db.query.users.findFirst({ where: eq(users.id, req.userId) });
  if (!user || user.status === "banned" || user.status === "suspended") {
    res.status(403).json({ error: "Account suspended or banned." });
    return;
  }

  next();
}

export const requireAdmin = requireAdminSession;

export const ADMIN_SESSION_COOKIE_NAME = "ac_admin_session";
export const ADMIN_REAUTH_COOKIE_NAME = "ac_admin_reauth";
export const ADMIN_ENROLLMENT_COOKIE_NAME = "ac_admin_enrollment";

export async function requireEmailVerified(req: Request, res: Response, next: NextFunction) {
  if (!req.userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }

  const { db } = await import("../db/client");
  const { users } = await import("../db/schema");
  const { eq } = await import("drizzle-orm");

  const user = await db.query.users.findFirst({ where: eq(users.id, req.userId) });
  if (!user) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }

  if (!user.isEmailVerified) {
    res.status(403).json({ error: "Email verification required to access this feature." });
    return;
  }

  next();
}

export async function requireAdminSession(req: Request, res: Response, next: NextFunction) {
  const adminToken = req.cookies?.[ADMIN_SESSION_COOKIE_NAME];
  const payload = adminToken ? verifySessionToken(adminToken) : null;

  if (!payload || payload.sessionPurpose !== 'admin' || !payload.adminEnrollmentId) {
    res.status(401).json({ code: 'ADMIN_SESSION_INVALID', error: 'Not authenticated as administrator.' });
    return;
  }

  const user = await sessionUser(payload);
  if (!user || user.status !== 'active' || !isStaffAdmin(user.role)) {
    res.status(403).json({ code: 'ADMIN_SESSION_INVALID', error: 'Administrative session expired or access restricted.' });
    return;
  }

  req.userId = user.id;
  req.sessionPayload = payload;
  req.sessionUser = user;
  next();
}

export function requireRecentAdminProof(req: Request, res: Response, next: NextFunction) {
  const session = req.sessionPayload;
  const proof = verifyAdminProof(req.cookies?.[ADMIN_REAUTH_COOKIE_NAME], 'reauth');
  if (!session || session.sessionPurpose !== 'admin' || !proof ||
    proof.sub !== session.sub || proof.sessionId !== session.jti) {
    res.status(428).json({ code: 'ADMIN_REAUTH_REQUIRED', error: 'Confirm your identity to continue.' });
    return;
  }
  next();
}

export async function requireOwnerAdmin(req: Request, res: Response, next: NextFunction) {
  await requireAdminSession(req, res, () => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) next();
    else requireRecentAdminProof(req, res, next);
  });
}
