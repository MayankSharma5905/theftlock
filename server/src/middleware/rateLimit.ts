import type { RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";

const passThrough: RequestHandler = (_req, _res, next) => next();

function limiter(limit: number, windowMinutes: number, enabled: boolean): RequestHandler {
  if (!enabled) return passThrough;
  return rateLimit({
    windowMs: windowMinutes * 60_000,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "Too many requests, try again later" } },
  });
}

export function createLimiters(enabled: boolean) {
  return {
    /** Login / register / refresh: slows down password guessing. */
    auth: limiter(20, 15, enabled),
    /** Enrollment: slows down guessing enrollment codes. */
    enroll: limiter(10, 15, enabled),
  };
}
