import request from "supertest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import type { PushMessage, PushSender } from "../src/services/push.js";

/** Records push messages instead of calling Firebase. Set `failWith` to make the next send throw. */
export class FakePush implements PushSender {
  sent: { token: string; message: PushMessage; ttlSeconds: number }[] = [];
  failWith?: Error;
  /** Runs before send() returns, e.g. to play a phone that answers faster than Firebase replies. */
  duringSend?: (message: PushMessage) => Promise<void>;

  async send(token: string, message: PushMessage, ttlSeconds: number) {
    if (this.failWith) {
      const err = this.failWith;
      this.failWith = undefined;
      throw err;
    }
    this.sent.push({ token, message, ttlSeconds });
    await this.duringSend?.(message);
  }

  reset() {
    this.sent = [];
    this.failWith = undefined;
    this.duringSend = undefined;
  }
}

export const push = new FakePush();
export const app = createApp({ push });
export const api = () => request(app);

export async function resetDatabase() {
  push.reset();
  await prisma.$executeRawUnsafe(
    'TRUNCATE "LocationReport", "Command", "EnrollmentCode", "Device", "Session", "User" CASCADE',
  );
}

export async function registerOwner(email = `owner-${crypto.randomUUID()}@example.com`) {
  const res = await api().post("/api/auth/register").send({ email, password: "correct horse battery" });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return {
    email,
    userId: res.body.user.id as string,
    accessToken: res.body.accessToken as string,
    refreshToken: res.body.refreshToken as string,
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

/** An owner with one device whose app has enrolled. */
export async function enrolledDevice(n = 1) {
  const owner = await registerOwner();
  const { deviceId, code } = await createDevice(owner.auth, n);
  const res = await api().post("/api/enroll").send(enrollBody(code));
  if (res.status !== 200) throw new Error(`enroll failed: ${res.status} ${JSON.stringify(res.body)}`);
  return {
    owner,
    deviceId,
    deviceAuth: { Authorization: `Bearer ${res.body.deviceToken}` },
  };
}
