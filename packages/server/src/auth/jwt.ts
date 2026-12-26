import "dotenv/config";
import dotenv from "dotenv";
import jwt from "jsonwebtoken";
import { createHmac, randomUUID } from 'node:crypto';
import { getAppEnvironment } from '../config/environment';

if (!process.env.JWT_SECRET) {
  dotenv.config({ path: "packages/server/.env" });
}

// A plain guarded const doesn't narrow to `string` inside functions defined
// later in the module (TS control-flow analysis doesn't carry across
// closures) — routing through a function with an explicit return type does.
function requireJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET is not set — copy packages/server/.env.example to .env and fill it in.");
  }
  return secret;
}
const JWT_SECRET = requireJwtSecret();

const EXPIRES_IN = "7d";
export const ADMIN_SESSION_TTL_SECONDS = 8 * 60 * 60;
export const ADMIN_PROOF_TTL_SECONDS = 5 * 60;
const isEnrollmentId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);
const sessionScope = () => {
  const environment = getAppEnvironment();
  return environment === 'staging' || environment === 'production'
    ? { issuer: `derasarium:${environment}`, audience: `derasarium:${environment}:api` } : {};
};

export type SessionTokenPayload = {
  sub: string; // user id
  credentialVersion?: string;
  jti?: string;
  exp?: number;
  issuedAtMs?: number;
  adminEnrollmentId?: string;
  sessionPurpose?: 'user' | 'admin';
};

export function credentialVersion(passwordHash: string): string {
  return createHmac('sha256', JWT_SECRET).update(`credential:${passwordHash}`).digest('hex');
}

export function signSessionToken(payload: SessionTokenPayload, passwordHash?: string): string {
  return jwt.sign({ ...payload, issuedAtMs: payload.issuedAtMs ?? Date.now(), jti: randomUUID(), sessionPurpose: payload.sessionPurpose ?? 'user',
    ...(passwordHash ? { credentialVersion: credentialVersion(passwordHash) } : {}) }, JWT_SECRET,
    { expiresIn: payload.sessionPurpose === 'admin' ? ADMIN_SESSION_TTL_SECONDS : EXPIRES_IN, ...sessionScope() });
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  try {
    const payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'], ...sessionScope() }) as jwt.JwtPayload;
    return typeof payload.sub === 'string' && !payload.purpose && typeof payload.exp === 'number' &&
      typeof payload.jti === 'string' && (payload.sessionPurpose === 'user' ||
        (payload.sessionPurpose === 'admin' && isEnrollmentId(payload.adminEnrollmentId) && typeof payload.issuedAtMs === 'number'))
      ? { sub: payload.sub, credentialVersion: payload.credentialVersion, jti: payload.jti,
          exp: payload.exp, sessionPurpose: payload.sessionPurpose, adminEnrollmentId: payload.adminEnrollmentId,
          issuedAtMs: sessionIssuedAt(payload.issuedAtMs, payload.exp) } : null;
  } catch {
    return null;
  }
}

// Transport-only proof issued through the authenticated HTTP session. Never
// usable as an HTTP session cookie, and never stored by the browser.
function sessionIssuedAt(value: unknown, sessionExpiry: number): number {
  return typeof value === 'number' ? value : sessionExpiry * 1000 - SESSION_COOKIE_MAX_AGE_MS;
}

export function signSocketTicket(userId: string, session?: SessionTokenPayload): string {
  const environment = getAppEnvironment();
  return jwt.sign({ sub: userId, purpose: 'socket', credentialVersion: session?.credentialVersion,
    jti: session?.jti, issuedAtMs: session?.issuedAtMs, sessionPurpose: session?.sessionPurpose, sessionExpiresAt: session?.exp }, JWT_SECRET, {
    expiresIn: '60s', issuer: `derasarium:${environment}`, audience: `derasarium:${environment}:socket`,
  });
}

export function verifySocketTicket(token: unknown): SessionTokenPayload | null {
  if (typeof token !== 'string' || !token) return null;
  try {
    const environment = getAppEnvironment();
    const payload = jwt.verify(token, JWT_SECRET, {
      algorithms: ['HS256'], issuer: `derasarium:${environment}`, audience: `derasarium:${environment}:socket`,
    }) as jwt.JwtPayload;
    return typeof payload.sub === 'string' && payload.purpose === 'socket' && typeof payload.exp === 'number' &&
      typeof payload.sessionExpiresAt === 'number' && payload.sessionExpiresAt > Date.now() / 1000 &&
      typeof payload.jti === 'string' && payload.sessionPurpose === 'user'
      ? { sub: payload.sub, credentialVersion: payload.credentialVersion, jti: payload.jti,
          exp: payload.sessionExpiresAt, issuedAtMs: sessionIssuedAt(payload.issuedAtMs, payload.sessionExpiresAt), sessionPurpose: 'user' } : null;
  } catch { return null; }
}

export const SESSION_COOKIE_NAME = "ac_session";
export function signGuestTicket(): string {
  return jwt.sign({sub:`guest_${randomUUID()}`,purpose:'guest'},JWT_SECRET,{
    expiresIn:EXPIRES_IN,issuer:`derasarium:${getAppEnvironment()}`,audience:`derasarium:${getAppEnvironment()}:guest`,
  });
}
export function verifyGuestTicket(token: unknown): string | null {
  if(typeof token !== 'string') return null;
  try {
    const payload=jwt.verify(token,JWT_SECRET,{algorithms:['HS256'],issuer:`derasarium:${getAppEnvironment()}`,
      audience:`derasarium:${getAppEnvironment()}:guest`}) as jwt.JwtPayload;
    return payload.purpose==='guest' && typeof payload.exp==='number' && typeof payload.sub==='string' &&
      /^guest_[a-f0-9-]{36}$/.test(payload.sub) ? payload.sub : null;
  } catch { return null; }
}

export const EMAIL_VERIFICATION_TOKEN_TTL_SECONDS = 15 * 60; // 15 minutes

export type EmailVerificationTokenPayload = {
  email: string;
  jti: string;
  exp: number;
};

// Short-lived proof that an email address passed 6-digit OTP verification prior
// to completing registration. Scoped with a distinct purpose + audience so it
// can never authenticate HTTP sessions or Socket.IO connections.
export function signEmailVerificationToken(email: string): string {
  const environment = getAppEnvironment();
  const normalizedEmail = email.trim().toLowerCase();
  return jwt.sign(
    {
      sub: normalizedEmail,
      jti: randomUUID(),
      purpose: "email_registration_verified",
    },
    JWT_SECRET,
    {
      expiresIn: EMAIL_VERIFICATION_TOKEN_TTL_SECONDS,
      issuer: `derasarium:${environment}`,
      audience: `derasarium:${environment}:email-verification`,
    },
  );
}

export function verifyEmailVerificationToken(token: unknown): EmailVerificationTokenPayload | null {
  if (typeof token !== "string" || token.length === 0) return null;
  try {
    const environment = getAppEnvironment();
    const payload = jwt.verify(token, JWT_SECRET, {
      algorithms: ["HS256"],
      issuer: `derasarium:${environment}`,
      audience: `derasarium:${environment}:email-verification`,
    }) as jwt.JwtPayload;
    if (
      payload.purpose !== "email_registration_verified" ||
      typeof payload.sub !== "string" ||
      payload.sub.length === 0 ||
      typeof payload.jti !== "string" ||
      payload.jti.length === 0 ||
      typeof payload.exp !== "number"
    ) {
      return null;
    }
    return {
      email: payload.sub.toLowerCase(),
      jti: payload.jti,
      exp: payload.exp,
    };
  } catch {
    return null;
  }
}
export const SESSION_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days, matches EXPIRES_IN

export type SessionCookieOptions = {
  httpOnly: boolean;
  sameSite: "lax" | "strict" | "none";
  secure: boolean;
  domain?: string;
  maxAge?: number;
};

export function getSessionCookieOptions(): SessionCookieOptions {
  const isProduction = process.env.NODE_ENV === "production";
  const sameSite = (process.env.COOKIE_SAMESITE as "lax" | "strict" | "none") || "lax";
  const domain = process.env.COOKIE_DOMAIN || undefined;

  return {
    httpOnly: true,
    sameSite,
    secure: isProduction || sameSite === "none",
    domain,
    maxAge: SESSION_COOKIE_MAX_AGE_MS,
  };
}

export function getClearCookieOptions(): Partial<SessionCookieOptions> {
  const isProduction = process.env.NODE_ENV === "production";
  const sameSite = (process.env.COOKIE_SAMESITE as "lax" | "strict" | "none") || "lax";
  const domain = process.env.COOKIE_DOMAIN || undefined;

  return {
    httpOnly: true,
    sameSite,
    secure: isProduction || sameSite === "none",
    domain,
  };
}



type AdminProofPurpose = 'enrollment' | 'reauth' | 'coin-reset-preview';
function adminProofScope(purpose: AdminProofPurpose) {
  const environment = getAppEnvironment();
  return { issuer: `derasarium:${environment}`, audience: `derasarium:${environment}:admin:${purpose}` };
}

export function signAdminProof(purpose: AdminProofPurpose, claims: Record<string, unknown>): string {
  return jwt.sign({ ...claims, purpose }, JWT_SECRET, { expiresIn: ADMIN_PROOF_TTL_SECONDS, ...adminProofScope(purpose) });
}

export function verifyAdminProof(value: unknown, purpose: AdminProofPurpose): jwt.JwtPayload | null {
  if (typeof value !== 'string') return null;
  try {
    const claims = jwt.verify(value, JWT_SECRET, { algorithms: ['HS256'], ...adminProofScope(purpose) });
    return typeof claims === 'object' && claims.purpose === purpose ? claims : null;
  } catch {
    return null;
  }
}
