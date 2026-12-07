import request from "supertest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";

export const app = createApp();
export const api = () => request(app);

export async function resetDatabase() {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "LocationReport", "Command", "EnrollmentCode", "Device", "User" CASCADE',
  );
}

export async function registerOwner(email = `owner-${crypto.randomUUID()}@example.com`) {
  const res = await api().post("/api/auth/register").send({ email, password: "correct horse battery" });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return {
    email,
    userId: res.body.user.id as string,
    accessToken: res.body.accessToken as string,
    auth: { Authorization: `Bearer ${res.body.accessToken}` },
  };
}

/** A valid 15-digit IMEI (Luhn check digit) built from a number. */
export function validImei(n: number) {
  const body = String(35_000_000_000_000 + n).padStart(14, "0");
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    let d = Number(body[i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return body + String((10 - (sum % 10)) % 10);
}

export function deviceBody(n = 1) {
  return {
    imei: validImei(n),
    name: `Test phone ${n}`,
    model: "Pixel 8",
    os: "Android",
    androidVersion: "15",
  };
}

export async function createDevice(auth: Record<string, string>, n = 1) {
  const res = await api().post("/api/devices").set(auth).send(deviceBody(n));
  if (res.status !== 201) throw new Error(`create device failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { deviceId: res.body.device.id as string, code: res.body.enrollment.code as string };
}

export function enrollBody(code: string) {
  return { code, fcmToken: "fcm-token-abc", fingerprint: "google/pixel8/15:user" };
}
