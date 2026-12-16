import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { api, createDevice, enrollBody, registerOwner, resetDatabase } from "./helpers.js";

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

async function ownerWithDevice() {
  const owner = await registerOwner();
  const device = await createDevice(owner.auth);
  return { owner, ...device };
}

describe("POST /api/enroll", () => {
  it("binds the app to the device and the portal shows it ONLINE", async () => {
    const { owner, deviceId, code } = await ownerWithDevice();

    const res = await api().post("/api/enroll").send(enrollBody(code));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deviceId, deviceName: "Test phone 1", deviceToken: expect.any(String) });

    const stored = await prisma.device.findUniqueOrThrow({ where: { id: deviceId } });
    expect(stored.status).toBe("ACTIVE");
    expect(stored.fcmToken).toBe("fcm-token-abc");
    expect(stored.deviceTokenHash).not.toBe(res.body.deviceToken); // only the hash is stored

    const view = await api().get(`/api/devices/${deviceId}`).set(owner.auth);
    expect(view.body.device.status).toBe("ACTIVE");
    expect(view.body.device.connection).toBe("ONLINE");
  });

  it("accepts the code typed in lowercase without the dash", async () => {
    const { code } = await ownerWithDevice();
    const res = await api().post("/api/enroll").send(enrollBody(code.replace("-", "").toLowerCase()));
    expect(res.status).toBe(200);
  });

  it("is single-use", async () => {
    const { code } = await ownerWithDevice();
    expect((await api().post("/api/enroll").send(enrollBody(code))).status).toBe(200);
    const again = await api().post("/api/enroll").send(enrollBody(code));
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe("INVALID_ENROLLMENT_CODE");
  });

  it("lets only one of two simultaneous requests with the same code succeed", async () => {
    const { code } = await ownerWithDevice();
    const results = await Promise.all([
      api().post("/api/enroll").send(enrollBody(code)),
      api().post("/api/enroll").send(enrollBody(code)),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  });

  it("rejects an expired code", async () => {
    const { deviceId, code } = await ownerWithDevice();
    await prisma.enrollmentCode.updateMany({ where: { deviceId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await api().post("/api/enroll").send(enrollBody(code));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_ENROLLMENT_CODE");
    const stored = await prisma.device.findUniqueOrThrow({ where: { id: deviceId } });
    expect(stored.status).toBe("PENDING");
  });

  it("rejects an unknown code and a replaced code", async () => {
    const { owner, deviceId, code: oldCode } = await ownerWithDevice();
    expect((await api().post("/api/enroll").send(enrollBody("ZZZZ-ZZZZ"))).status).toBe(400);

    await api().post(`/api/devices/${deviceId}/enrollment-code`).set(owner.auth);
    expect((await api().post("/api/enroll").send(enrollBody(oldCode))).status).toBe(400);
  });

  it("re-enrolling with a new code replaces the old device token", async () => {
    const { owner, deviceId, code } = await ownerWithDevice();
    const first = await api().post("/api/enroll").send(enrollBody(code));

    const fresh = await api().post(`/api/devices/${deviceId}/enrollment-code`).set(owner.auth);
    const second = await api().post("/api/enroll").send(enrollBody(fresh.body.enrollment.code));
    expect(second.status).toBe(200);

    const oldToken = await api().post("/api/heartbeat").set("Authorization", `Bearer ${first.body.deviceToken}`);
    expect(oldToken.status).toBe(401);
    const newToken = await api().post("/api/heartbeat").set("Authorization", `Bearer ${second.body.deviceToken}`);
    expect(newToken.status).toBe(200);
  });

  it("is rate limited", async () => {
    const limited = request(createApp({ rateLimit: true }));
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push((await limited.post("/api/enroll").send(enrollBody("ZZZZ-ZZZZ"))).status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 400)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});

describe("POST /api/heartbeat", () => {
  it("updates lastSeenAt and the FCM token", async () => {
    const { deviceId, code } = await ownerWithDevice();
    const { deviceToken } = (await api().post("/api/enroll").send(enrollBody(code))).body;
    const before = await prisma.device.findUniqueOrThrow({ where: { id: deviceId } });

    const res = await api()
      .post("/api/heartbeat")
      .set("Authorization", `Bearer ${deviceToken}`)
      .send({ fcmToken: "rotated-fcm-token" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ trackingUntil: null });

    const after = await prisma.device.findUniqueOrThrow({ where: { id: deviceId } });
    expect(after.fcmToken).toBe("rotated-fcm-token");
    expect(after.lastSeenAt!.getTime()).toBeGreaterThanOrEqual(before.lastSeenAt!.getTime());
  });

  it("stores the battery level the phone reports and shows it to the owner", async () => {
    const { owner, deviceId, code } = await ownerWithDevice();
    const { deviceToken } = (await api().post("/api/enroll").send(enrollBody(code))).body;
    const phone = { Authorization: `Bearer ${deviceToken}` };

    const none = await api().get(`/api/devices/${deviceId}`).set(owner.auth);
    expect(none.body.device.battery).toBeNull();

    const res = await api().post("/api/heartbeat").set(phone).send({ battery: { level: 42, charging: true } });
    expect(res.status).toBe(200);

    const seen = await api().get(`/api/devices/${deviceId}`).set(owner.auth);
    expect(seen.body.device.battery).toMatchObject({ level: 42, charging: true });
    expect(typeof seen.body.device.battery.updatedAt).toBe("string");

    // A heartbeat without battery keeps the last known value.
    await api().post("/api/heartbeat").set(phone).send({});
    const kept = await api().get(`/api/devices/${deviceId}`).set(owner.auth);
    expect(kept.body.device.battery).toMatchObject({ level: 42, charging: true });

    for (const battery of [{ level: 101, charging: false }, { level: 50.5, charging: false }, { level: 50 }]) {
      expect((await api().post("/api/heartbeat").set(phone).send({ battery })).status).toBe(400);
    }
  });

  it("rejects a missing or wrong device token, and owner tokens", async () => {
    const { owner } = await ownerWithDevice();
    expect((await api().post("/api/heartbeat")).status).toBe(401);
    expect((await api().post("/api/heartbeat").set("Authorization", "Bearer not-a-token")).status).toBe(401);
    expect((await api().post("/api/heartbeat").set(owner.auth)).status).toBe(401);
  });
});
