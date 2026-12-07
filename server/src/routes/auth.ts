import { Router } from "express";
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

const RefreshBody = z.object({ refreshToken: z.string().min(1) });

export const authRouter = Router();

authRouter.post("/register", async (req, res) => {
  const { email, password } = Credentials.parse(req.body);
  res.status(201).json(await auth.register(email, password));
});

authRouter.post("/login", async (req, res) => {
  const { email, password } = LoginBody.parse(req.body);
  res.json(await auth.login(email, password));
});

authRouter.post("/refresh", async (req, res) => {
  const { refreshToken } = RefreshBody.parse(req.body);
  res.json(await auth.refresh(refreshToken));
});

authRouter.get("/me", requireOwner, async (req, res) => {
  res.json({ user: await auth.getUser(ownerId(req)) });
});
