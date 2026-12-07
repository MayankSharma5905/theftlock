import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/db.js";
import { api, registerOwner, resetDatabase } from "./helpers.js";

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

describe("POST /api/auth/register", () => {
  it("creates an account and returns tokens, never the password hash", async () => {
    const res = await api().post("/api/auth/register").send({ email: "Alice@Example.com", password: "s3cure-pass" });
    expect(res.status).toBe(201);
    expect(res.body.user).toEqual({ id: expect.any(String), email: "alice@example.com" });
    expect(res.body.accessToken).toEqual(expect.any(String));
    expect(res.body.refreshToken).toEqual(expect.any(String));
    expect(JSON.stringify(res.body)).not.toContain("passwordHash");

    const stored = await prisma.user.findUniqueOrThrow({ where: { email: "alice@example.com" } });
    expect(stored.passwordHash).toMatch(/^\$argon2/);
  });

  it("rejects a duplicate email regardless of case", async () => {
    await registerOwner("bob@example.com");
    const res = await api().post("/api/auth/register").send({ email: "BOB@example.com", password: "another-pass" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("EMAIL_TAKEN");
  });

  it("validates email and password", async () => {
    const badEmail = await api().post("/api/auth/register").send({ email: "nope", password: "long-enough" });
    expect(badEmail.status).toBe(400);
    const shortPw = await api().post("/api/auth/register").send({ email: "c@example.com", password: "short" });
    expect(shortPw.status).toBe(400);
    expect(shortPw.body.error.code).toBe("VALIDATION_FAILED");
  });

  it("returns 400 for malformed JSON", async () => {
    const res = await api().post("/api/auth/register").set("Content-Type", "application/json").send("{bad");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_JSON");
  });
});

describe("POST /api/auth/login", () => {
  it("logs in with the right password", async () => {
    const owner = await registerOwner("dana@example.com");
    const res = await api().post("/api/auth/login").send({ email: "DANA@example.com", password: "correct horse battery" });
    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(owner.userId);
    expect(res.body.accessToken).toEqual(expect.any(String));
  });

  it("gives the same error for a wrong password and an unknown email", async () => {
    await registerOwner("erin@example.com");
    const wrongPw = await api().post("/api/auth/login").send({ email: "erin@example.com", password: "wrong-password" });
    const unknown = await api().post("/api/auth/login").send({ email: "nobody@example.com", password: "wrong-password" });
    expect(wrongPw.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(unknown.body).toEqual(wrongPw.body);
  });
});

describe("tokens", () => {
  it("refresh returns new tokens", async () => {
    const reg = await api().post("/api/auth/register").send({ email: "f@example.com", password: "long-enough" });
    const res = await api().post("/api/auth/refresh").send({ refreshToken: reg.body.refreshToken });
    expect(res.status).toBe(200);
    const me = await api().get("/api/auth/me").set("Authorization", `Bearer ${res.body.accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe("f@example.com");
  });

  it("does not accept an access token as a refresh token, or the reverse", async () => {
    const reg = await api().post("/api/auth/register").send({ email: "g@example.com", password: "long-enough" });
    const refreshWithAccess = await api().post("/api/auth/refresh").send({ refreshToken: reg.body.accessToken });
    expect(refreshWithAccess.status).toBe(401);
    const meWithRefresh = await api().get("/api/auth/me").set("Authorization", `Bearer ${reg.body.refreshToken}`);
    expect(meWithRefresh.status).toBe(401);
  });

  it("rejects missing and tampered access tokens", async () => {
    expect((await api().get("/api/auth/me")).status).toBe(401);
    const owner = await registerOwner();
    const tampered = owner.accessToken.slice(0, -2) + (owner.accessToken.endsWith("A") ? "BB" : "AA");
    expect((await api().get("/api/auth/me").set("Authorization", `Bearer ${tampered}`)).status).toBe(401);
  });
});
