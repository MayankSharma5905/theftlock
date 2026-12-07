import type { Request, RequestHandler } from "express";
import "../types/express.js";
import { unauthorized } from "../lib/errors.js";
import { verifyOwnerToken } from "../lib/tokens.js";
import { findDeviceByToken } from "../services/deviceService.js";

function bearerToken(req: Request) {
  const header = req.get("authorization");
  const match = header?.match(/^Bearer\s+(\S+)$/i);
  return match?.[1];
}

/** Portal requests: requires a valid owner access token. */
export const requireOwner: RequestHandler = (req, _res, next) => {
  const token = bearerToken(req);
  const userId = token ? verifyOwnerToken(token, "access") : null;
  if (!userId) return next(unauthorized("Invalid or expired access token"));
  req.userId = userId;
  next();
};

/** App requests: requires the device token issued at enrollment. */
export const requireDevice: RequestHandler = async (req, _res, next) => {
  const token = bearerToken(req);
  const device = token ? await findDeviceByToken(token) : null;
  if (!device) return next(unauthorized("Invalid device token"));
  req.device = device;
  next();
};

/** For handlers behind requireOwner / requireDevice. */
export const ownerId = (req: Request) => req.userId!;
export const currentDevice = (req: Request) => req.device!;
