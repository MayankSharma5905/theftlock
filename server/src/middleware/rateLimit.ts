import type { Request, RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";

const passThrough: RequestHandler = (_req, _res, next) => next();

function limiter(
  limit: number,
  windowMinutes: number,
  enabled: boolean,
  keyGenerator?: (req: Request) => string,
): RequestHandler {
  if (!enabled) return passThrough;
  return rateLimit({
    windowMs: windowMinutes * 60_000,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "Too many requests, try again later" } },
    ...(keyGenerator ? { keyGenerator } : {}),
  });
}

export function createLimiters(enabled: boolean) {
  return {
    /** Login / register: slows down password guessing. Per IP. */
    credentials: limiter(20, 15, enabled),
    /** Refresh / logout: only stops floods; normal use is one refresh per 15 minutes per tab. Per IP. */
    session: limiter(120, 15, enabled),
    /** Enrollment: slows down guessing enrollment codes. Per IP. */
    enroll: limiter(10, 15, enabled),
    /**
     * Locate / alarm: each one wakes the phone and uses its battery. Per
     * owner account (runs after requireOwner), so it follows the account
     * across networks.
     */
    commands: limiter(30, 10, enabled, (req) => `owner:${req.userId}`),
  };
}
