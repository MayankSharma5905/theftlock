import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { purgeOldLocations } from "../src/services/commandService.js";
import { PushError } from "../src/services/push.js";
import { api, createDevice, enrolledDevice, push, registerOwner, resetDatabase } from "./helpers.js";

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

const fix = (over: Record<string, unknown> = {}) => ({
  lat: 28.6139,
  lng: 77.209,
  accuracy: 12.5,
  capturedAt: new Date().toISOString(),
  ...over,
});

async function locate(owner: { auth: Record<string, string> }, deviceId: string) {
  const res = await api().post(`/api/devices/${deviceId}/locate`).set(owner.auth);
  expect(res.status).toBe(201);
  return res.body.command as { id: string; status: string; type: string };
}

describe("POST /api/devices/:id/locate", () => {
  it("records a command and wakes the phone with a push message", async () => {
    const { owner, deviceId } = await enrolledDevice();
    const command = await locate(owner, deviceId);

    expect(command).toMatchObject({ type: "LOCATE", status: "SENT", error: null, location: null });
    expect(push.sent).toEqual([
      { token: "fcm-token-abc", message: { type: "LOCATE", commandId: command.id }, ttlSeconds: 600 },
    ]);
  });

  it("keeps DONE when the phone answers before Firebase's reply arrives", async () => {
    const { owner, deviceId, deviceAuth } = await enrolledDevice();
    push.duringSend = async (message) => {
      const res = await api().post("/api/location").set(deviceAuth).send(fix({ commandId: message.commandId }));
      expect(res.status).toBe(201);
    };
    const command = await locate(owner, deviceId);
    expect(command.status).toBe("DONE");
    const stored = await api().get(`/api/devices/${deviceId}/commands/${command.id}`).set(owner.auth);
    expect(stored.body.command.status).toBe("DONE");
  });

  it("refuses a device whose app hasn't enrolled yet", async () => {
    const owner = await registerOwner();
    const { deviceId } = await createDevice(owner.auth);
    const res = await api().post(`/api/devices/${deviceId}/locate`).set(owner.auth);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("DEVICE_NOT_ENROLLED");
    expect(push.sent).toHaveLength(0);
  });

  it("returns 404 for another owner's device and sends nothing", async () => {
    const { deviceId } = await enrolledDevice(1);
    const stranger = await registerOwner();
    const res = await api().post(`/api/devices/${deviceId}/locate`).set(stranger.auth);
    expect(res.status).toBe(404);
    expect(push.sent).toHaveLength(0);
    expect(await prisma.command.count()).toBe(0);
  });

  it("marks the command FAILED with a readable reason when the push fails", async () => {
    const { owner, deviceId } = await enrolledDevice();
    push.failWith = new PushError("The phone can't be reached. The app may have been uninstalled.", true);
    const res = await api().post(`/api/devices/${deviceId}/locate`).set(owner.auth);
    expect(res.status).toBe(201);
    expect(res.body.command).toMatchObject({ status: "FAILED", error: expect.stringContaining("can't be reached") });
  });

  it("does not leak internal error text for unexpected push failures", async () => {
    const { owner, deviceId } = await enrolledDevice();
    push.failWith = new Error("socket hang up at 10.0.0.5:443");
    const res = await api().post(`/api/devices/${deviceId}/locate`).set(owner.auth);
    expect(res.body.command.status).toBe("FAILED");
    expect(res.body.command.error).not.toContain("10.0.0.5");
  });
});

describe("POST /api/devices/:id/alarm", () => {
  it("sends ALARM_START and ALARM_STOP", async () => {
    const { owner, deviceId } = await enrolledDevice();
    const start = await api().post(`/api/devices/${deviceId}/alarm`).set(owner.auth).send({ action: "start" });
    const stop = await api().post(`/api/devices/${deviceId}/alarm`).set(owner.auth).send({ action: "stop" });
    expect(start.body.command.type).toBe("ALARM_START");
    expect(stop.body.command.type).toBe("ALARM_STOP");
    expect(push.sent.map((s) => s.message.type)).toEqual(["ALARM_START", "ALARM_STOP"]);
  });

  it("rejects an unknown action", async () => {
    const { owner, deviceId } = await enrolledDevice();
    const res = await api().post(`/api/devices/${deviceId}/alarm`).set(owner.auth).send({ action: "explode" });
    expect(res.status).toBe(400);
    expect(push.sent).toHaveLength(0);
  });
});

describe("POST /api/devices/:id/tracking", () => {
  const track = (owner: { auth: Record<string, string> }, deviceId: string, action: string) =>
    api().post(`/api/devices/${deviceId}/tracking`).set(owner.auth).send({ action });
  const heartbeat = async (deviceAuth: Record<string, string>) =>
    (await api().post("/api/heartbeat").set(deviceAuth).send({})).body.trackingUntil;

  it("switches tracking on and off, and tells the phone in every reply", async () => {
    const { owner, deviceId, deviceAuth } = await enrolledDevice();
    expect(await heartbeat(deviceAuth)).toBeNull();

    const start = await track(owner, deviceId, "start");
    expect(start.status).toBe(201);
    expect(start.body.command).toMatchObject({ type: "TRACK_START", status: "SENT" });
    const hours = (new Date(start.body.trackingUntil).getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeCloseTo(24, 1);
    expect(await heartbeat(deviceAuth)).toBe(start.body.trackingUntil);
    const posted = await api().post("/api/location").set(deviceAuth).send(fix());
    expect(posted.body.trackingUntil).toBe(start.body.trackingUntil);
    const view = await api().get(`/api/devices/${deviceId}`).set(owner.auth);
    expect(view.body.device.trackingUntil).toBe(start.body.trackingUntil);

    const stop = await track(owner, deviceId, "stop");
    expect(stop.body).toMatchObject({ command: { type: "TRACK_STOP" }, trackingUntil: null });
    expect(await heartbeat(deviceAuth)).toBeNull();
    expect(push.sent.map((s) => s.message.type)).toEqual(["TRACK_START", "TRACK_STOP"]);
  });

  it("still reaches the phone at its next check-in when the push fails", async () => {
    const { owner, deviceId, deviceAuth } = await enrolledDevice();
    push.failWith = new PushError("nope");
    const start = await track(owner, deviceId, "start");
    expect(start.body.command.status).toBe("FAILED");
    expect(await heartbeat(deviceAuth)).toBe(start.body.trackingUntil);
  });

  it("is off once its time is over", async () => {
    const { owner, deviceId, deviceAuth } = await enrolledDevice();
    await track(owner, deviceId, "start");
    await prisma.device.update({ where: { id: deviceId }, data: { trackingUntil: new Date(Date.now() - 1000) } });
    expect(await heartbeat(deviceAuth)).toBeNull();
  });

  it("refuses a bad action, another owner, and a phone that isn't connected", async () => {
    const { owner, deviceId, deviceAuth } = await enrolledDevice();
    expect((await track(owner, deviceId, "maybe")).status).toBe(400);
    const stranger = await registerOwner();
    expect((await track(stranger, deviceId, "start")).status).toBe(404);
    const pending = await createDevice(stranger.auth, 2);
    expect((await track(stranger, pending.deviceId, "start")).status).toBe(409);
    expect(await heartbeat(deviceAuth)).toBeNull();
    expect(push.sent).toHaveLength(0);
  });
});

describe("POST /api/devices/:id/lock", () => {
  const body = { message: " Lost phone. Please call me. ", phone: "+91 98765-43210" };
  const lock = { message: "Lost phone. Please call me.", phone: "+919876543210" };

  it("sends the message and number to the phone, and lists them if the push was missed", async () => {
    const { owner, deviceId, deviceAuth } = await enrolledDevice();
    const res = await api().post(`/api/devices/${deviceId}/lock`).set(owner.auth).send(body);
    expect(res.status).toBe(201);
    const { command } = res.body;
    expect(command).toMatchObject({ type: "LOCK", status: "SENT", lock });
    expect(push.sent.map((s) => s.message)).toEqual([{ type: "LOCK", commandId: command.id, lock }]);

    const pending = await api().get("/api/commands/pending").set(deviceAuth);
    expect(pending.body.commands).toMatchObject([{ id: command.id, type: "LOCK", lock }]);

    await api().post(`/api/commands/${command.id}/ack`).set(deviceAuth).send({ status: "DONE" });
    const after = await api().get(`/api/devices/${deviceId}/commands/${command.id}`).set(owner.auth);
    expect(after.body.command.status).toBe("DONE");
  });

  it.each([
    ["no message", { ...body, message: "  " }],
    ["a message that is too long", { ...body, message: "x".repeat(201) }],
    ["no number", { message: body.message }],
    ["letters in the number", { ...body, phone: "call me" }],
    ["a dialer code", { ...body, phone: "*#06#123456" }],
  ])("rejects %s", async (_name, bad) => {
    const { owner, deviceId } = await enrolledDevice();
    const res = await api().post(`/api/devices/${deviceId}/lock`).set(owner.auth).send(bad);
    expect(res.status).toBe(400);
    expect(push.sent).toHaveLength(0);
  });

  it("returns 404 for another owner's device", async () => {
    const { deviceId } = await enrolledDevice();
    const stranger = await registerOwner();
    const res = await api().post(`/api/devices/${deviceId}/lock`).set(stranger.auth).send(body);
    expect(res.status).toBe(404);
    expect(push.sent).toHaveLength(0);
  });
});

describe("POST /api/location", () => {
  it("answers a LOCATE command: stores the fix, completes the command, updates the device", async () => {
    const { owner, deviceId, deviceAuth } = await enrolledDevice();
    const command = await locate(owner, deviceId);

    const res = await api().post("/api/location").set(deviceAuth).send(fix({ commandId: command.id }));
    expect(res.status).toBe(201);
    expect(res.body.location).toMatchObject({ lat: 28.6139, lng: 77.209, accuracy: 12.5, commandId: command.id });

    const status = await api().get(`/api/devices/${deviceId}/commands/${command.id}`).set(owner.auth);
    expect(status.body.command).toMatchObject({ status: "DONE", location: { lat: 28.6139, lng: 77.209 } });

    const device = await api().get(`/api/devices/${deviceId}`).set(owner.auth);
    expect(device.body.device.lastLocation).toMatchObject({ lat: 28.6139, lng: 77.209, accuracy: 12.5 });

    const history = await api().get(`/api/devices/${deviceId}/locations`).set(owner.auth);
    expect(history.body.locations).toHaveLength(1);
  });

  it("keeps the newest fix as the last location when an older one arrives late", async () => {
    const { owner, deviceId, deviceAuth } = await enrolledDevice();
    const newer = new Date().toISOString();
    const older = new Date(Date.now() - 10 * 60_000).toISOString();

    await api().post("/api/location").set(deviceAuth).send(fix({ lat: 10, capturedAt: newer }));
    await api().post("/api/location").set(deviceAuth).send(fix({ lat: 20, capturedAt: older }));

    const device = await api().get(`/api/devices/${deviceId}`).set(owner.auth);
    expect(device.body.device.lastLocation.lat).toBe(10);
    const history = await api().get(`/api/devices/${deviceId}/locations`).set(owner.auth);
    expect(history.body.locations.map((l: { lat: number }) => l.lat)).toEqual([10, 20]);
  });

  it("accepts a routine fix without a command, and leaves an open LOCATE open", async () => {
    const { owner, deviceId, deviceAuth } = await enrolledDevice();
    const command = await locate(owner, deviceId);
    const res = await api()
      .post("/api/location")
      .set(deviceAuth)
      .send(fix({ battery: { level: 14, charging: false } }));
    expect(res.status).toBe(201);
    expect(res.body.location.commandId).toBeNull();

    const { device } = (await api().get(`/api/devices/${deviceId}`).set(owner.auth)).body;
    expect(device).toMatchObject({ lastLocation: { lat: 28.6139 }, battery: { level: 14, charging: false } });
    const after = await api().get(`/api/devices/${deviceId}/commands/${command.id}`).set(owner.auth);
    expect(after.body.command.status).toBe("SENT");
  });

  it("purges history past the retention period but keeps the last known location", async () => {
    const { owner, deviceId, deviceAuth } = await enrolledDevice();
    const day = 24 * 60 * 60_000;
    const old = await api().post("/api/location").set(deviceAuth).send(fix());
    const recent = await api().post("/api/location").set(deviceAuth).send(fix());
    const age = (id: string, days: number) =>
      prisma.locationReport.update({ where: { id }, data: { receivedAt: new Date(Date.now() - days * day) } });
    await age(old.body.location.id, 31);
    await age(recent.body.location.id, 29);

    expect(await purgeOldLocations()).toBe(1);
    const history = await api().get(`/api/devices/${deviceId}/locations`).set(owner.auth);
    expect(history.body.locations.map((l: { id: string }) => l.id)).toEqual([recent.body.location.id]);

    await age(recent.body.location.id, 31);
    expect(await purgeOldLocations()).toBe(1);
    const device = await api().get(`/api/devices/${deviceId}`).set(owner.auth);
    expect(device.body.device.lastLocation.lat).toBe(28.6139);
  });

  it("rejects a command from another device and a non-LOCATE command", async () => {
    const a = await enrolledDevice(1);
    const b = await enrolledDevice(2);
    const bCommand = await locate(b.owner, b.deviceId);
    const otherDevice = await api().post("/api/location").set(a.deviceAuth).send(fix({ commandId: bCommand.id }));
    expect(otherDevice.status).toBe(404);

    const alarm = await api().post(`/api/devices/${a.deviceId}/alarm`).set(a.owner.auth).send({ action: "start" });
    const wrongType = await api().post("/api/location").set(a.deviceAuth).send(fix({ commandId: alarm.body.command.id }));
    expect(wrongType.status).toBe(400);
    expect(wrongType.body.error.code).toBe("WRONG_COMMAND_TYPE");
  });

  it("validates coordinates and timestamps", async () => {
    const { deviceAuth } = await enrolledDevice();
    const future = new Date(Date.now() + 60 * 60_000).toISOString();
    for (const bad of [{ lat: 91 }, { lng: -181 }, { accuracy: -1 }, { capturedAt: "yesterday" }, { capturedAt: future }]) {
      const res = await api().post("/api/location").set(deviceAuth).send(fix(bad));
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
  });

  it("requires a device token", async () => {
    const { owner } = await enrolledDevice();
    expect((await api().post("/api/location").send(fix())).status).toBe(401);
    expect((await api().post("/api/location").set(owner.auth).send(fix())).status).toBe(401);
  });
});

describe("POST /api/commands/:id/ack", () => {
  it("moves status forward and never backwards", async () => {
    const { owner, deviceId, deviceAuth } = await enrolledDevice();
    const command = await locate(owner, deviceId);
    const ack = (status: string) => api().post(`/api/commands/${command.id}/ack`).set(deviceAuth).send({ status });
    const current = async () =>
      (await api().get(`/api/devices/${deviceId}/commands/${command.id}`).set(owner.auth)).body.command.status;

    expect((await ack("DELIVERED")).status).toBe(204);
    expect(await current()).toBe("DELIVERED");
    await ack("DONE");
    expect(await current()).toBe("DONE");
    await ack("DELIVERED"); // late duplicate
    expect(await current()).toBe("DONE");
    await ack("FAILED"); // can't change a finished command either
    expect(await current()).toBe("DONE");
  });

  it("stores the phone's failure reason", async () => {
    const { owner, deviceId, deviceAuth } = await enrolledDevice();
    const command = await locate(owner, deviceId);
    await api()
      .post(`/api/commands/${command.id}/ack`)
      .set(deviceAuth)
      .send({ status: "FAILED", error: "Location permission denied" });
    const res = await api().get(`/api/devices/${deviceId}/commands/${command.id}`).set(owner.auth);
    expect(res.body.command).toMatchObject({ status: "FAILED", error: "Location permission denied" });
  });

  it("returns 404 for another device's command", async () => {
    const a = await enrolledDevice(1);
    const b = await enrolledDevice(2);
    const command = await locate(b.owner, b.deviceId);
    const res = await api().post(`/api/commands/${command.id}/ack`).set(a.deviceAuth).send({ status: "DONE" });
    expect(res.status).toBe(404);
  });
});

describe("expiry and pending commands", () => {
  it("shows an unanswered command as EXPIRED after the TTL", async () => {
    const { owner, deviceId } = await enrolledDevice();
    const command = await locate(owner, deviceId);
    await prisma.command.update({ where: { id: command.id }, data: { createdAt: new Date(Date.now() - 11 * 60_000) } });
    const res = await api().get(`/api/devices/${deviceId}/commands/${command.id}`).set(owner.auth);
    expect(res.body.command.status).toBe("EXPIRED");
  });

  it("lists only sent, unacknowledged, unexpired commands for the phone", async () => {
    const { owner, deviceId, deviceAuth } = await enrolledDevice();
    const waiting = await locate(owner, deviceId);
    const acked = await locate(owner, deviceId);
    const expired = await locate(owner, deviceId);
    push.failWith = new PushError("nope");
    const failed = await locate(owner, deviceId);
    expect(failed.status).toBe("FAILED");

    await api().post(`/api/commands/${acked.id}/ack`).set(deviceAuth).send({ status: "DELIVERED" });
    await prisma.command.update({ where: { id: expired.id }, data: { createdAt: new Date(Date.now() - 11 * 60_000) } });

    const res = await api().get("/api/commands/pending").set(deviceAuth);
    expect(res.status).toBe(200);
    expect(res.body.commands.map((c: { id: string }) => c.id)).toEqual([waiting.id]);
  });
});

describe("GET /api/devices/:id/commands", () => {
  it("lists newest first and validates limit", async () => {
    const { owner, deviceId } = await enrolledDevice();
    const first = await locate(owner, deviceId);
    const second = await locate(owner, deviceId);
    const res = await api().get(`/api/devices/${deviceId}/commands?limit=1`).set(owner.auth);
    expect(res.body.commands.map((c: { id: string }) => c.id)).toEqual([second.id]);
    expect(first.id).not.toBe(second.id);
    expect((await api().get(`/api/devices/${deviceId}/commands?limit=0`).set(owner.auth)).status).toBe(400);
  });
});

describe("command rate limit", () => {
  it("limits each owner separately", async () => {
    const limited = request(createApp({ rateLimit: true, push }));
    const a = await enrolledDevice(1);
    const b = await enrolledDevice(2);

    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) {
      statuses.push((await limited.post(`/api/devices/${a.deviceId}/locate`).set(a.owner.auth)).status);
    }
    expect(statuses.slice(0, 30).every((s) => s === 201)).toBe(true);
    expect(statuses[30]).toBe(429);

    const otherOwner = await limited.post(`/api/devices/${b.deviceId}/locate`).set(b.owner.auth);
    expect(otherOwner.status).toBe(201);
  });
});
