import { config } from "../config.js";
import { prisma } from "../db.js";
import { conflict, HttpError, notFound } from "../lib/errors.js";
import { formatEnrollmentCode, generateEnrollmentCode, normalizeEnrollmentCode } from "../lib/enrollmentCode.js";
import { hashDeviceToken, newDeviceToken } from "../lib/tokens.js";
import { Prisma, type Device } from "../generated/prisma/client.js";

type Tx = Prisma.TransactionClient;

export interface NewDeviceInput {
  imei: string;
  name: string;
  model: string;
  os: string;
  androidVersion: string;
}

export type Connection = "PENDING" | "ONLINE" | "OFFLINE" | "DISABLED";

/** What the portal sees. Never includes the token hash, FCM token, or fingerprint. */
export function toDeviceView(device: Device, now = new Date()) {
  return {
    id: device.id,
    imei: device.imei,
    name: device.name,
    model: device.model,
    os: device.os,
    androidVersion: device.androidVersion,
    status: device.status,
    connection: connectionOf(device, now),
    lastSeenAt: device.lastSeenAt,
    lastLocation:
      device.lastLat != null && device.lastLng != null
        ? { lat: device.lastLat, lng: device.lastLng, accuracy: device.lastAccuracy, locatedAt: device.lastLocatedAt }
        : null,
    battery:
      device.batteryLevel != null && device.batteryAt != null
        ? { level: device.batteryLevel, charging: device.batteryCharging ?? false, updatedAt: device.batteryAt }
        : null,
    trackingUntil: trackingUntilOf(device, now),
    createdAt: device.createdAt,
  };
}

/** When live tracking ends, or null if it's off or already over. Sent to the portal and to the phone. */
export function trackingUntilOf(device: Device, now = new Date()) {
  return device.trackingUntil && device.trackingUntil > now ? device.trackingUntil : null;
}

/** Battery state the phone sends along with its heartbeats, locations and acks. */
export interface BatteryInput {
  level: number;
  charging: boolean;
}

/** Device columns to update for a battery report; empty when the phone sent none. */
export function batteryData(battery?: BatteryInput) {
  return battery ? { batteryLevel: battery.level, batteryCharging: battery.charging, batteryAt: new Date() } : {};
}

function connectionOf(device: Device, now: Date): Connection {
  if (device.status === "DISABLED") return "DISABLED";
  if (device.status === "PENDING") return "PENDING";
  const windowMs = config.HEARTBEAT_ONLINE_WINDOW_MINUTES * 60_000;
  return device.lastSeenAt && now.getTime() - device.lastSeenAt.getTime() <= windowMs ? "ONLINE" : "OFFLINE";
}

/** Replaces any unused codes for the device with a fresh one. */
async function issueCode(tx: Tx, deviceId: string) {
  await tx.enrollmentCode.deleteMany({ where: { deviceId, usedAt: null } });
  const expiresAt = new Date(Date.now() + config.ENROLLMENT_CODE_TTL_MINUTES * 60_000);

  // 31^8 ≈ 8.5e11 codes, so a collision is very unlikely; retry a few times if one happens.
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateEnrollmentCode();
    const exists = await tx.enrollmentCode.findUnique({ where: { code }, select: { id: true } });
    if (exists) continue;
    await tx.enrollmentCode.create({ data: { code, deviceId, expiresAt } });
    return { code: formatEnrollmentCode(code), expiresAt };
  }
  throw new Error("Could not generate a unique enrollment code");
}

export async function createDevice(ownerId: string, input: NewDeviceInput) {
  const existing = await prisma.device.findUnique({
    where: { ownerId_imei: { ownerId, imei: input.imei } },
    select: { id: true },
  });
  if (existing) throw conflict("DEVICE_EXISTS", "You have already registered a device with this IMEI");

  return prisma.$transaction(async (tx) => {
    const device = await tx.device.create({ data: { ...input, ownerId } });
    const enrollment = await issueCode(tx, device.id);
    return { device: toDeviceView(device), enrollment };
  });
}

export async function listDevices(ownerId: string) {
  const devices = await prisma.device.findMany({ where: { ownerId }, orderBy: { createdAt: "desc" } });
  const now = new Date();
  return devices.map((d) => toDeviceView(d, now));
}

/** 404 (not 403) for someone else's device, so ids of other accounts' devices aren't confirmed. */
export async function getOwnedDevice(ownerId: string, deviceId: string) {
  const device = await prisma.device.findFirst({ where: { id: deviceId, ownerId } });
  if (!device) throw notFound("Device not found");
  return device;
}

export async function newEnrollmentCode(ownerId: string, deviceId: string) {
  const device = await getOwnedDevice(ownerId, deviceId);
  if (device.status === "DISABLED") throw conflict("DEVICE_DISABLED", "This device is disabled");
  return prisma.$transaction((tx) => issueCode(tx, device.id));
}

const INVALID_CODE = new HttpError(400, "INVALID_ENROLLMENT_CODE", "Enrollment code is invalid or has expired");

/**
 * Binds the app on a phone to a device row. The code is single-use: the
 * conditional updateMany means two simultaneous requests with the same code
 * cannot both succeed. Enrolling again with a new code replaces the old
 * device token (e.g. after reinstalling the app).
 */
export async function enroll(rawCode: string, fcmToken: string, fingerprint: string) {
  const code = normalizeEnrollmentCode(rawCode);
  const now = new Date();
  const deviceToken = newDeviceToken();

  const device = await prisma.$transaction(async (tx) => {
    const row = await tx.enrollmentCode.findUnique({ where: { code } });
    if (!row) throw INVALID_CODE;

    const claimed = await tx.enrollmentCode.updateMany({
      where: { id: row.id, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (claimed.count !== 1) throw INVALID_CODE;

    const target = await tx.device.findUniqueOrThrow({ where: { id: row.deviceId } });
    if (target.status === "DISABLED") throw INVALID_CODE;

    return tx.device.update({
      where: { id: target.id },
      data: {
        status: "ACTIVE",
        fcmToken,
        fingerprint,
        deviceTokenHash: hashDeviceToken(deviceToken),
        lastSeenAt: now,
      },
    });
  });

  return { deviceId: device.id, deviceName: device.name, deviceToken };
}

export async function findDeviceByToken(token: string) {
  return prisma.device.findFirst({
    where: { deviceTokenHash: hashDeviceToken(token), status: "ACTIVE" },
  });
}

export async function recordHeartbeat(deviceId: string, fcmToken?: string, battery?: BatteryInput) {
  await prisma.device.update({
    where: { id: deviceId },
    data: { lastSeenAt: new Date(), ...(fcmToken ? { fcmToken } : {}), ...batteryData(battery) },
  });
}
