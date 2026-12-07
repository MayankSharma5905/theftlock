import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/db.js";
import { api, createDevice, deviceBody, registerOwner, resetDatabase } from "./helpers.js";

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

describe("POST /api/devices", () => {
  it("requires an owner token", async () => {
    const res = await api().post("/api/devices").send(deviceBody());
    expect(res.status).toBe(401);
  });

  it("creates a PENDING device with a short-lived enrollment code", async () => {
    const owner = await registerOwner();
    const before = Date.now();
    const res = await api().post("/api/devices").set(owner.auth).send(deviceBody());

    expect(res.status).toBe(201);
    expect(res.body.device).toMatchObject({
      imei: deviceBody().imei,
      name: "Test phone 1",
      status: "PENDING",
      connection: "PENDING",
      lastSeenAt: null,
    });
    expect(res.body.enrollment.code).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
    const ttl = new Date(res.body.enrollment.expiresAt).getTime() - before;
    expect(ttl).toBeGreaterThan(14 * 60_000);
    expect(ttl).toBeLessThanOrEqual(15 * 60_000 + 5_000);

    const body = JSON.stringify(res.body);
    expect(body).not.toContain("deviceTokenHash");
    expect(body).not.toContain("fcmToken");
  });

  it("accepts an IMEI typed with spaces or dashes", async () => {
    const owner = await registerOwner();
    const imei = deviceBody().imei;
    const spaced = `${imei.slice(0, 2)} ${imei.slice(2, 8)}-${imei.slice(8)}`;
    const res = await api().post("/api/devices").set(owner.auth).send({ ...deviceBody(), imei: spaced });
    expect(res.status).toBe(201);
    expect(res.body.device.imei).toBe(imei);
  });

  it("rejects an invalid IMEI", async () => {
    const owner = await registerOwner();
    const good = deviceBody().imei;
    const badCheckDigit = good.slice(0, 14) + String((Number(good[14]) + 1) % 10);
    for (const imei of ["12345", "abcdefghijklmno", badCheckDigit]) {
      const res = await api().post("/api/devices").set(owner.auth).send({ ...deviceBody(), imei });
      expect(res.status, imei).toBe(400);
    }
  });

  it("rejects the same IMEI twice for one owner, but allows it for another owner", async () => {
    const a = await registerOwner();
    const b = await registerOwner();
    await createDevice(a.auth);
    const dup = await api().post("/api/devices").set(a.auth).send(deviceBody());
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("DEVICE_EXISTS");
    const other = await api().post("/api/devices").set(b.auth).send(deviceBody());
    expect(other.status).toBe(201);
  });
});

describe("reading devices", () => {
  it("lists only the caller's devices", async () => {
    const a = await registerOwner();
    const b = await registerOwner();
    await createDevice(a.auth, 1);
    await createDevice(a.auth, 2);
    await createDevice(b.auth, 3);

    const res = await api().get("/api/devices").set(a.auth);
    expect(res.status).toBe(200);
    expect(res.body.devices.map((d: { name: string }) => d.name).sort()).toEqual(["Test phone 1", "Test phone 2"]);
  });

  it("returns 404 for another owner's device", async () => {
    const a = await registerOwner();
    const b = await registerOwner();
    const { deviceId } = await createDevice(a.auth);

    expect((await api().get(`/api/devices/${deviceId}`).set(a.auth)).status).toBe(200);
    expect((await api().get(`/api/devices/${deviceId}`).set(b.auth)).status).toBe(404);
    expect((await api().post(`/api/devices/${deviceId}/enrollment-code`).set(b.auth)).status).toBe(404);
  });
});

describe("POST /api/devices/:id/enrollment-code", () => {
  it("issues a new code and invalidates the previous unused one", async () => {
    const owner = await registerOwner();
    const { deviceId, code: oldCode } = await createDevice(owner.auth);

    const res = await api().post(`/api/devices/${deviceId}/enrollment-code`).set(owner.auth);
    expect(res.status).toBe(201);
    expect(res.body.enrollment.code).not.toBe(oldCode);

    const codes = await prisma.enrollmentCode.findMany({ where: { deviceId } });
    expect(codes).toHaveLength(1);
    expect(codes[0].code).toBe(res.body.enrollment.code.replace("-", ""));
  });
});
