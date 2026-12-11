import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { ownerId, requireOwner } from "../middleware/auth.js";
import * as auth from "../services/authService.js";

const Credentials = z.object({
  email: z.email().trim().toLowerCase().max(254),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
});

const LoginBody = z.object({
  email: z.string().trim().toLowerCase().max(254),
  password: z.string().max(128),
});

const RefreshBody = z.object({ refreshToken: z.string().min(1).max(2048) });

interface AuthLimiters {
  /** Login and register: the endpoints that take a password. */
  credentials: RequestHandler;
  /** Refresh and logout: looser, a normal portal refreshes every 15 minutes. */
  session: RequestHandler;
}

export function createAuthRouter(limiters: AuthLimiters) {
  const router = Router();

  router.post("/register", limiters.credentials, async (req, res) => {
    const { email, password } = Credentials.parse(req.body);
    res.status(201).json(await auth.register(email, password));
  });

  router.post("/login", limiters.credentials, async (req, res) => {
    const { email, password } = LoginBody.parse(req.body);
    res.json(await auth.login(email, password));
  });

  router.post("/refresh", limiters.session, async (req, res) => {
    const { refreshToken } = RefreshBody.parse(req.body);
    res.json(await auth.refresh(refreshToken));
  });

  /** Ends this browser's session. Always 204, so it is safe to call with a stale token. */
  router.post("/logout", limiters.session, async (req, res) => {
    const { refreshToken } = RefreshBody.parse(req.body);
    await auth.logout(refreshToken);
    res.status(204).end();
  });

  /** Ends every session of this account, e.g. after signing in on a computer that isn't yours. */
  router.post("/logout-all", requireOwner, async (req, res) => {
    await auth.revokeAllSessions(ownerId(req));
    res.status(204).end();
  });

  router.get("/me", requireOwner, async (req, res) => {
    res.json({ user: await auth.getUser(ownerId(req)) });
  });

  return router;
}
