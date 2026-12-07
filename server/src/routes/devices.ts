import { Router } from "express";
import { z } from "zod";
import { isValidImei } from "../lib/imei.js";
import { ownerId } from "../middleware/auth.js";
import * as devices from "../services/deviceService.js";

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

/** Owner routes. Mounted behind requireOwner. */
export const devicesRouter = Router();

devicesRouter.post("/", async (req, res) => {
  const input = NewDeviceBody.parse(req.body);
  res.status(201).json(await devices.createDevice(ownerId(req), input));
});

devicesRouter.get("/", async (req, res) => {
  res.json({ devices: await devices.listDevices(ownerId(req)) });
});

devicesRouter.get("/:id", async (req, res) => {
  const device = await devices.getOwnedDevice(ownerId(req), req.params.id);
  res.json({ device: devices.toDeviceView(device) });
});

devicesRouter.post("/:id/enrollment-code", async (req, res) => {
  const enrollment = await devices.newEnrollmentCode(ownerId(req), req.params.id);
  res.status(201).json({ enrollment });
});
