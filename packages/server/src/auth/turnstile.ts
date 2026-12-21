import { isIP } from "node:net";
import type { NextFunction, Request, Response } from "express";
import ipaddr from "ipaddr.js";
import { logger } from "../utils/safeLogger";

const TURNSTILE_SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TURNSTILE_TOKEN_MAX_LENGTH = 2048;
const TURNSTILE_TIMEOUT_MS = 10_000;

export const TURNSTILE_ERROR_CODE = "TURNSTILE_VERIFICATION_FAILED";
export const TURNSTILE_ERROR_MESSAGE =
  "Human verification failed. Please complete the security check and try again.";

export type TurnstileVerifyOptions = {
  token: unknown;
  remoteIp?: string;
  expectedAction?: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
};

export type TurnstileVerifyResult = {
  ok: boolean;
  bypassed?: boolean;
  errorCodes?: string[];
  reason?: string;
};

export type RequireTurnstileOptions = {
  action?: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
};

export function isTurnstileEnforced(env: NodeJS.ProcessEnv = process.env): boolean {
  const enabledFlag = (env.TURNSTILE_ENABLED ?? "").trim().toLowerCase();
  if (enabledFlag === "true") return true;
  if (enabledFlag === "false") return false;
  return (env.TURNSTILE_SECRET_KEY ?? "").trim().length > 0;
}

function extractCleanRemoteIp(address: string | undefined): string | undefined {
  if (!address) return undefined;
  const trimmed = address.trim();
  if (!trimmed || isIP(trimmed) === 0) return undefined;
  try {
    return ipaddr.process(trimmed).toString();
  } catch {
    return undefined;
  }
}

function parseOriginsFromEnv(env: NodeJS.ProcessEnv): string[] {
  const envOrigins = env.ALLOWED_ORIGINS?.trim() ? env.ALLOWED_ORIGINS : env.CLIENT_ORIGIN;
  const parsedOrigins = envOrigins
    ? envOrigins
        .split(",")
        .map((o) => o.trim())
        .filter((o) => o.length > 0)
    : [];

  const isProduction = env.NODE_ENV === "production";
  if (!isProduction) {
    const devDefaults = [
      "http://localhost:5173",
      "http://127.0.0.1:5173",
      "http://localhost:3000",
      "http://127.0.0.1:3000",
    ];
    return Array.from(new Set([...devDefaults, ...parsedOrigins]));
  }

  if (parsedOrigins.length === 0) {
    return [
      "https://derasarium.com",
      "https://www.derasarium.com",
      "https://staging.derasarium.com",
    ];
  }

  return parsedOrigins;
}

function getAllowedTurnstileHostnames(env: NodeJS.ProcessEnv): Set<string> {
  const explicit = (env.TURNSTILE_ALLOWED_HOSTNAMES ?? "").trim();
  if (explicit.length > 0) {
    return new Set(
      explicit
        .split(",")
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean),
    );
  }

  const hostnames = new Set<string>();
  for (const origin of parseOriginsFromEnv(env)) {
    try {
      const host = new URL(origin).hostname.trim().toLowerCase();
      if (host) hostnames.add(host);
    } catch {
      // Ignore malformed origins
    }
  }
  return hostnames;
}

export async function verifyTurnstileToken(
  options: TurnstileVerifyOptions,
): Promise<TurnstileVerifyResult> {
  const env = options.env ?? process.env;
  if (!isTurnstileEnforced(env)) {
    return { ok: true, bypassed: true };
  }

  const secret = (env.TURNSTILE_SECRET_KEY ?? "").trim();
  if (!secret) {
    logger.warn("[turnstile] Verification failed closed: TURNSTILE_SECRET_KEY is not configured.");
    return { ok: false, reason: "missing_secret" };
  }

  if (typeof options.token !== "string") {
    return { ok: false, reason: "missing_or_invalid_token" };
  }

  const trimmedToken = options.token.trim();
  if (trimmedToken.length === 0 || trimmedToken.length > TURNSTILE_TOKEN_MAX_LENGTH) {
    return { ok: false, reason: "invalid_token_length" };
  }

  const allowedHostnames = getAllowedTurnstileHostnames(env);
  if (allowedHostnames.size === 0) {
    logger.warn("[turnstile] Verification failed closed: no allowed hostnames configured.");
    return { ok: false, reason: "no_allowed_hostnames" };
  }

  const formBody = new URLSearchParams({
    secret,
    response: trimmedToken,
  });
  const cleanIp = extractCleanRemoteIp(options.remoteIp);
  if (cleanIp) {
    formBody.set("remoteip", cleanIp);
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  let response: globalThis.Response;
  try {
    response = await fetchImpl(TURNSTILE_SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: formBody.toString(),
      signal: AbortSignal.timeout(TURNSTILE_TIMEOUT_MS),
    });
  } catch (err) {
    logger.warn("[turnstile] Siteverify network/timeout failure", {
      error: err instanceof Error ? err.message : "unknown_error",
    });
    return { ok: false, reason: "siteverify_network_error" };
  }

  if (!response.ok) {
    logger.warn("[turnstile] Siteverify returned non-2xx HTTP status", {
      status: response.status,
    });
    return { ok: false, reason: "siteverify_http_error" };
  }

  let data: Record<string, unknown>;
  try {
    const parsed = (await response.json()) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, reason: "siteverify_invalid_json" };
    }
    data = parsed as Record<string, unknown>;
  } catch {
    logger.warn("[turnstile] Siteverify returned invalid JSON body");
    return { ok: false, reason: "siteverify_invalid_json" };
  }

  const errorCodes = Array.isArray(data["error-codes"])
    ? data["error-codes"].filter((c): c is string => typeof c === "string")
    : [];

  if (data.success !== true) {
    logger.warn("[turnstile] Siteverify rejected token", { errorCodes });
    return { ok: false, errorCodes, reason: "siteverify_rejected" };
  }

  const returnedHostname =
    typeof data.hostname === "string" ? data.hostname.trim().toLowerCase() : "";
  if (!returnedHostname || !allowedHostnames.has(returnedHostname)) {
    logger.warn("[turnstile] Siteverify hostname mismatch", {
      hostname: returnedHostname || null,
    });
    return { ok: false, errorCodes, reason: "hostname_mismatch" };
  }

  if (options.expectedAction) {
    const returnedAction = typeof data.action === "string" ? data.action.trim() : "";
    if (returnedAction !== options.expectedAction) {
      logger.warn("[turnstile] Siteverify action mismatch", {
        expectedAction: options.expectedAction,
        actualAction: returnedAction || null,
      });
      return { ok: false, errorCodes, reason: "action_mismatch" };
    }
  }

  return { ok: true };
}

export function requireTurnstile(options: RequireTurnstileOptions = {}) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const env = options.env ?? process.env;
    const result = await verifyTurnstileToken({
      token: req.body?.["cf-turnstile-response"],
      remoteIp: req.ip || req.socket?.remoteAddress,
      expectedAction: options.action,
      env,
      fetchImpl: options.fetchImpl,
    });

    if (!result.ok) {
      res.status(403).json({
        error: TURNSTILE_ERROR_MESSAGE,
        code: TURNSTILE_ERROR_CODE,
      });
      return;
    }

    next();
  };
}
