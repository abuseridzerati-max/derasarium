import type { CorsOptions } from "cors";

import { getAppEnvironment } from './environment'

// Administrative and player origins must never be interchangeable on a shared API.
export function isStaffOrigin(origin: string | undefined): boolean {
  const environment = getAppEnvironment()
  if (environment === 'staging') return origin === 'https://admin-staging.derasarium.com'
  if (environment === 'production') return origin === 'https://admin.derasarium.com'
  return process.env.NODE_ENV !== 'production' && isOriginAllowed(origin)
}

export function isSocketOrigin(origin: string | undefined): boolean {
  return isOriginAllowed(origin) || isStaffOrigin(origin)
}

// Environment-driven origin allowlist helper
export function getAllowedOrigins(): string[] {
  const envOrigins = process.env.ALLOWED_ORIGINS ?? process.env.CLIENT_ORIGIN;
  const parsedOrigins = envOrigins
    ? envOrigins.split(",").map((o) => o.trim()).filter((o) => o.length > 0)
    : [];

  const isProduction = process.env.NODE_ENV === "production";

  if (isProduction) {
    const app = getAppEnvironment()
    const canonical = app === 'staging' ? ['https://staging.derasarium.com'] :
      app === 'production' ? ['https://derasarium.com','https://www.derasarium.com'] : []
    if (canonical.length) return canonical.filter(origin => !parsedOrigins.length || parsedOrigins.includes(origin))
  }

  if (!isProduction) {
    // Development default origins
    const devDefaults = [
      "http://localhost:5173",
      "http://127.0.0.1:5173",
      "http://localhost:3000",
      "http://127.0.0.1:3000",
    ];
    return Array.from(new Set([...devDefaults, ...parsedOrigins]));
  }

  // Production fallback if no ALLOWED_ORIGINS specified
  if (parsedOrigins.length === 0) {
    return ["https://derasarium.com", "https://www.derasarium.com", "https://staging.derasarium.com"];
  }

  return parsedOrigins.filter(origin => !/^https:\/\/admin(?:-staging)?\.derasarium\.com$/.test(origin));
}

export function isOriginAllowed(origin: string | undefined): boolean {
  // Allow non-browser / same-origin requests without an Origin header
  if (!origin) return true;

  const allowed = getAllowedOrigins();
  return allowed.includes(origin);
}

export const corsOptions: CorsOptions = {
  origin: (origin, callback) => {
    if (isOriginAllowed(origin)) {
      callback(null, true);
    } else {
      callback(new Error(`CORS policy violation: Origin '${origin}' is not allowed.`));
    }
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "X-Requested-With",
    "X-Idempotency-Key",
    "Accept",
    "Origin",
  ],
  exposedHeaders: ["Set-Cookie"],
  maxAge: 86400, // 24 hours preflight cache
};

export const adminCorsOptions: CorsOptions = {
  ...corsOptions,
  origin: (origin, callback) => callback(null, isStaffOrigin(origin)),
}

export const socketIoCorsOptions = {
  origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
    if (isSocketOrigin(origin)) {
      callback(null, true);
    } else {
      callback(new Error(`Socket.IO CORS policy violation: Origin '${origin}' is not allowed.`));
    }
  },
  credentials: true,
  methods: ["GET", "POST"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "X-Requested-With",
    "X-Idempotency-Key",
    "Accept",
    "Origin",
  ],
};
