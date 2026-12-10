import { config } from "../config.js";
import { prisma } from "../db.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import type { Command, CommandStatus, CommandType, Device, LocationReport } from "../generated/prisma/client.js";
import { getOwnedDevice } from "./deviceService.js";
import { PushError, type PushSender } from "./push.js";

// ---------- Views ----------

export function toLocationView(l: LocationReport) {
  return {
    id: l.id,
    lat: l.lat,
    lng: l.lng,
    accuracy: l.accuracy,
    capturedAt: l.capturedAt,
    receivedAt: l.receivedAt,
    commandId: l.commandId,
  };
}

const OPEN: CommandStatus[] = ["PENDING", "SENT", "DELIVERED"];

/** An open command the phone never finished within COMMAND_TTL_SECONDS. */
function isExpired(c: Command, now: number) {
  return OPEN.includes(c.status) && now - c.createdAt.getTime() > config.COMMAND_TTL_SECONDS * 1000;
}

type CommandWithLocation = Command & { locations?: LocationReport[] };

export function toCommandView(c: CommandWithLocation, now = Date.now()) {
  return {
    id: c.id,
    type: c.type,
    status: isExpired(c, now) ? ("EXPIRED" as const) : c.status,
    error: c.error,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    /** For LOCATE: the newest fix the phone sent for this command. */
    location: c.locations?.[0] ? toLocationView(c.locations[0]) : null,
  };
}

const latestLocation = { locations: { orderBy: { capturedAt: "desc" as const }, take: 1 } };

// ---------- Owner side ----------

/**
 * Records a command and wakes the phone with a push message. A failed push
 * still returns the command, marked FAILED with a reason the portal can show.
 */
export async function sendCommand(push: PushSender, ownerId: string, deviceId: string, type: CommandType) {
  const device = await getOwnedDevice(ownerId, deviceId);
  if (device.status !== "ACTIVE" || !device.fcmToken) {
    throw conflict("DEVICE_NOT_ENROLLED", "The app on this phone isn't connected yet");
  }

  const command = await prisma.command.create({ data: { deviceId: device.id, type } });
  try {
    await push.send(device.fcmToken, { type, commandId: command.id }, config.COMMAND_TTL_SECONDS);
    const sent = await prisma.command.update({ where: { id: command.id }, data: { status: "SENT" } });
    return toCommandView(sent);
  } catch (err) {
    if (!(err instanceof PushError)) console.error("Unexpected push failure:", err);
    const message = err instanceof PushError ? err.message : "Couldn't send the command to the phone";
    const failed = await prisma.command.update({
      where: { id: command.id },
      data: { status: "FAILED", error: message },
    });
    return toCommandView(failed);
  }
}

export async function getCommand(ownerId: string, deviceId: string, commandId: string) {
  const device = await getOwnedDevice(ownerId, deviceId);
  const command = await prisma.command.findFirst({
    where: { id: commandId, deviceId: device.id },
    include: latestLocation,
  });
  if (!command) throw notFound("Command not found");
  return toCommandView(command);
}

export async function listCommands(ownerId: string, deviceId: string, limit: number) {
  const device = await getOwnedDevice(ownerId, deviceId);
  const commands = await prisma.command.findMany({
    where: { deviceId: device.id },
    orderBy: { createdAt: "desc" },
    take: limit,
    include: latestLocation,
  });
  const now = Date.now();
  return commands.map((c) => toCommandView(c, now));
}

export async function listLocations(ownerId: string, deviceId: string, limit: number) {
  const device = await getOwnedDevice(ownerId, deviceId);
  const locations = await prisma.locationReport.findMany({
    where: { deviceId: device.id },
    orderBy: { capturedAt: "desc" },
    take: limit,
  });
  return locations.map(toLocationView);
}

// ---------- Device side ----------

async function deviceCommand(device: Device, commandId: string) {
  const command = await prisma.command.findFirst({ where: { id: commandId, deviceId: device.id } });
  if (!command) throw notFound("Command not found");
  return command;
}

export interface LocationInput {
  lat: number;
  lng: number;
  accuracy?: number;
  capturedAt: Date;
  commandId?: string;
}

/** Stores a fix from the phone. If it answers a LOCATE command, that command is DONE. */
export async function recordLocation(device: Device, input: LocationInput) {
  const command = input.commandId ? await deviceCommand(device, input.commandId) : undefined;
  if (command && command.type !== "LOCATE") {
    throw badRequest("WRONG_COMMAND_TYPE", "Locations can only answer a LOCATE command");
  }

  const report = await prisma.$transaction(async (tx) => {
    const created = await tx.locationReport.create({
      data: {
        deviceId: device.id,
        commandId: command?.id,
        lat: input.lat,
        lng: input.lng,
        accuracy: input.accuracy,
        capturedAt: input.capturedAt,
      },
    });

    // Only move "last location" forward: a delayed older fix must not overwrite a newer one.
    await tx.device.updateMany({
      where: { id: device.id, OR: [{ lastLocatedAt: null }, { lastLocatedAt: { lte: input.capturedAt } }] },
      data: { lastLat: input.lat, lastLng: input.lng, lastAccuracy: input.accuracy ?? null, lastLocatedAt: input.capturedAt },
    });
    await tx.device.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } });

    if (command) {
      await tx.command.updateMany({
        where: { id: command.id, status: { in: OPEN } },
        data: { status: "DONE", error: null },
      });
    }
    return created;
  });

  return toLocationView(report);
}

const RANK: Record<CommandStatus, number> = { PENDING: 0, SENT: 1, DELIVERED: 2, DONE: 3, FAILED: 3 };

export type AckStatus = Extract<CommandStatus, "DELIVERED" | "DONE" | "FAILED">;

/**
 * The phone reports progress on a command. Status only moves forward, so a
 * late or repeated ack is harmless: DELIVERED after DONE changes nothing.
 */
export async function ackCommand(device: Device, commandId: string, status: AckStatus, error?: string) {
  const command = await deviceCommand(device, commandId);
  const earlier = (Object.keys(RANK) as CommandStatus[]).filter((s) => RANK[s] < RANK[status]);
  // Conditional update, so two acks arriving together can't move the status backwards.
  await prisma.command.updateMany({
    where: { id: command.id, status: { in: earlier } },
    data: { status, error: status === "FAILED" ? (error ?? "The phone couldn't complete the command") : null },
  });
  await prisma.device.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } });
}

/**
 * Commands sent to this phone that it hasn't acknowledged and that are still
 * valid. The app checks this on start-up in case a push message was lost.
 */
export async function pendingCommands(device: Device) {
  const since = new Date(Date.now() - config.COMMAND_TTL_SECONDS * 1000);
  const commands = await prisma.command.findMany({
    where: { deviceId: device.id, status: "SENT", createdAt: { gt: since } },
    orderBy: { createdAt: "asc" },
  });
  return commands.map((c) => ({ id: c.id, type: c.type, createdAt: c.createdAt }));
}
