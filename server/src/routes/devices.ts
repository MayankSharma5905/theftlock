import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { isValidImei } from "../lib/imei.js";
import { ownerId } from "../middleware/auth.js";
import * as commands from "../services/commandService.js";
import * as devices from "../services/deviceService.js";
import type { PushSender } from "../services/push.js";

const text = (max: number) => z.string().trim().min(1).max(max);

const NewDeviceBody = z.object({
  imei: z
    .string()
    .transform((s) => s.replace(/[\s-]/g, ""))
    .refine(isValidImei, "IMEI must be 15 digits with a valid check digit"),
  name: text(80),
  model: text(80),
  os: text(40),
  androidVersion: text(20),
});

/** For the alarm and for live tracking. */
const SwitchBody = z.object({ action: z.enum(["start", "stop"]) });

const LockBody = z.object({
  message: text(200),
  // Digits only (with an optional +), so it can never be a "*#…" code the phone would run.
  phone: z
    .string()
    .transform((s) => s.replace(/[\s().-]/g, ""))
    .refine((s) => /^\+?[0-9]{6,15}$/.test(s), "Enter a valid phone number, e.g. +91 98765 43210"),
});

const limitQuery = (fallback: number, max: number) =>
  z.object({ limit: z.coerce.number().int().min(1).max(max).default(fallback) });

/** Owner routes. Mounted behind requireOwner. */
export function createDevicesRouter(push: PushSender, commandLimiter: RequestHandler) {
  const router = Router();

  router.post("/", async (req, res) => {
    const input = NewDeviceBody.parse(req.body);
    res.status(201).json(await devices.createDevice(ownerId(req), input));
  });

  router.get("/", async (req, res) => {
    res.json({ devices: await devices.listDevices(ownerId(req)) });
  });

  router.get("/:id", async (req, res) => {
    const device = await devices.getOwnedDevice(ownerId(req), req.params.id);
    res.json({ device: devices.toDeviceView(device) });
  });

  router.post("/:id/enrollment-code", async (req, res) => {
    const enrollment = await devices.newEnrollmentCode(ownerId(req), req.params.id);
    res.status(201).json({ enrollment });
  });

  // ---- Commands ----

  router.post<{ id: string }>("/:id/locate", commandLimiter, async (req, res) => {
    const command = await commands.sendCommand(push, ownerId(req), req.params.id, "LOCATE");
    res.status(201).json({ command });
  });

  router.post<{ id: string }>("/:id/alarm", commandLimiter, async (req, res) => {
    const { action } = SwitchBody.parse(req.body);
    const type = action === "start" ? "ALARM_START" : "ALARM_STOP";
    const command = await commands.sendCommand(push, ownerId(req), req.params.id, type);
    res.status(201).json({ command });
  });

  router.post<{ id: string }>("/:id/tracking", commandLimiter, async (req, res) => {
    const { action } = SwitchBody.parse(req.body);
    res.status(201).json(await commands.setTracking(push, ownerId(req), req.params.id, action === "start"));
  });

  router.post<{ id: string }>("/:id/lock", commandLimiter, async (req, res) => {
    const lock = LockBody.parse(req.body);
    const command = await commands.sendCommand(push, ownerId(req), req.params.id, "LOCK", lock);
    res.status(201).json({ command });
  });

  router.get("/:id/commands", async (req, res) => {
    const { limit } = limitQuery(20, 100).parse(req.query);
    res.json({ commands: await commands.listCommands(ownerId(req), req.params.id, limit) });
  });

  router.get("/:id/commands/:commandId", async (req, res) => {
    res.json({ command: await commands.getCommand(ownerId(req), req.params.id, req.params.commandId) });
  });

  router.get("/:id/locations", async (req, res) => {
    const { limit } = limitQuery(50, 500).parse(req.query);
    res.json({ locations: await commands.listLocations(ownerId(req), req.params.id, limit) });
  });

  return router;
}
