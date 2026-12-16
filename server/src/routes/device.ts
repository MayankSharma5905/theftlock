import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { currentDevice, requireDevice } from "../middleware/auth.js";
import * as commands from "../services/commandService.js";
import * as devices from "../services/deviceService.js";

const EnrollBody = z.object({
  code: z.string().trim().min(1).max(32),
  fcmToken: z.string().min(1).max(4096),
  fingerprint: z.string().min(1).max(512),
});

/** Optional on every report from the phone: its battery right now. */
const Battery = z
  .object({
    level: z.number().int().min(0).max(100),
    charging: z.boolean(),
  })
  .optional();

const HeartbeatBody = z.object({
  fcmToken: z.string().min(1).max(4096).optional(),
  battery: Battery,
});

/** Phone clocks can drift a little; anything further in the future is a bad timestamp. */
const MAX_CLOCK_SKEW_MS = 5 * 60_000;

const LocationBody = z.object({
  commandId: z.string().min(1).max(64).optional(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(1_000_000).optional(),
  capturedAt: z.iso
    .datetime({ offset: true })
    .transform((s) => new Date(s))
    .refine((d) => d.getTime() <= Date.now() + MAX_CLOCK_SKEW_MS, "capturedAt is in the future"),
  battery: Battery,
});

const AckBody = z.object({
  status: z.enum(["DELIVERED", "DONE", "FAILED"]),
  error: z.string().trim().min(1).max(500).optional(),
  battery: Battery,
});

/** Routes called by the Android app. */
export function createDeviceRouter(enrollLimiter: RequestHandler) {
  const router = Router();

  router.post("/enroll", enrollLimiter, async (req, res) => {
    const { code, fcmToken, fingerprint } = EnrollBody.parse(req.body);
    res.json(await devices.enroll(code, fcmToken, fingerprint));
  });

  router.post("/heartbeat", requireDevice, async (req, res) => {
    const { fcmToken, battery } = HeartbeatBody.parse(req.body ?? {});
    await devices.recordHeartbeat(currentDevice(req).id, fcmToken, battery);
    res.json({ trackingUntil: devices.trackingUntilOf(currentDevice(req)) });
  });

  router.post("/location", requireDevice, async (req, res) => {
    const input = LocationBody.parse(req.body);
    const location = await commands.recordLocation(currentDevice(req), input);
    res.status(201).json({ location, trackingUntil: devices.trackingUntilOf(currentDevice(req)) });
  });

  router.get("/commands/pending", requireDevice, async (req, res) => {
    res.json({ commands: await commands.pendingCommands(currentDevice(req)) });
  });

  router.post<{ id: string }>("/commands/:id/ack", requireDevice, async (req, res) => {
    const { status, error, battery } = AckBody.parse(req.body);
    await commands.ackCommand(currentDevice(req), req.params.id, status, error, battery);
    res.status(204).end();
  });

  return router;
}
