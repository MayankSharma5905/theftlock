import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { currentDevice, requireDevice } from "../middleware/auth.js";
import * as devices from "../services/deviceService.js";

const EnrollBody = z.object({
  code: z.string().trim().min(1).max(32),
  fcmToken: z.string().min(1).max(4096),
  fingerprint: z.string().min(1).max(512),
});

const HeartbeatBody = z.object({
  fcmToken: z.string().min(1).max(4096).optional(),
});

/** Routes called by the Android app. */
export function createDeviceRouter(enrollLimiter: RequestHandler) {
  const router = Router();

  router.post("/enroll", enrollLimiter, async (req, res) => {
    const { code, fcmToken, fingerprint } = EnrollBody.parse(req.body);
    res.json(await devices.enroll(code, fcmToken, fingerprint));
  });

  router.post("/heartbeat", requireDevice, async (req, res) => {
    const { fcmToken } = HeartbeatBody.parse(req.body ?? {});
    await devices.recordHeartbeat(currentDevice(req).id, fcmToken);
    res.status(204).end();
  });

  return router;
}
