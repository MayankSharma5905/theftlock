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

  it("refresh rotates: the old refresh token and its access token stop working", async () => {
    const owner = await registerOwner();
    const res = await api().post("/api/auth/refresh").send({ refreshToken: owner.refreshToken });
    expect(res.status).toBe(200);
    expect(res.body.refreshToken).not.toBe(owner.refreshToken);

    expect((await api().get("/api/auth/me").set(owner.auth)).status).toBe(401);
    // Within the grace window a replayed token is refused without ending other sessions.
    const replay = await api().post("/api/auth/refresh").send({ refreshToken: owner.refreshToken });
    expect(replay.status).toBe(401);
    const me = await api().get("/api/auth/me").set("Authorization", `Bearer ${res.body.accessToken}`);
    expect(me.status).toBe(200);
  });

  it("two refreshes with the same token: exactly one wins", async () => {
    const owner = await registerOwner();
    const [a, b] = await Promise.all([
      api().post("/api/auth/refresh").send({ refreshToken: owner.refreshToken }),
      api().post("/api/auth/refresh").send({ refreshToken: owner.refreshToken }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 401]);
  });

  it("a rotated refresh token used again later ends every session of the account", async () => {
    const owner = await registerOwner();
    const laptop = await api().post("/api/auth/login").send({ email: owner.email, password: "correct horse battery" });
    const rotated = await api().post("/api/auth/refresh").send({ refreshToken: owner.refreshToken });
    expect(rotated.status).toBe(200);

    // Pretend the rotation happened a while ago, then the old token turns up again (a stolen copy).
    await prisma.session.updateMany({
      where: { userId: owner.userId, replacedBy: { not: null } },
      data: { revokedAt: new Date(Date.now() - 5 * 60_000) },
    });
    const thief = await api().post("/api/auth/refresh").send({ refreshToken: owner.refreshToken });
    expect(thief.status).toBe(401);

    const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
    expect((await api().get("/api/auth/me").set(bearer(rotated.body.accessToken))).status).toBe(401);
    expect((await api().get("/api/auth/me").set(bearer(laptop.body.accessToken))).status).toBe(401);
    expect((await api().post("/api/auth/refresh").send({ refreshToken: rotated.body.refreshToken })).status).toBe(401);
  });

  it("rejects missing and tampered access tokens", async () => {
    expect((await api().get("/api/auth/me")).status).toBe(401);
    const owner = await registerOwner();
    const tampered = owner.accessToken.slice(0, -2) + (owner.accessToken.endsWith("A") ? "BB" : "AA");
    expect((await api().get("/api/auth/me").set("Authorization", `Bearer ${tampered}`)).status).toBe(401);
  });
});

describe("logout", () => {
  it("ends this session at once, both tokens, and leaves other sessions alone", async () => {
    const owner = await registerOwner();
    const other = await api().post("/api/auth/login").send({ email: owner.email, password: "correct horse battery" });

    const res = await api().post("/api/auth/logout").send({ refreshToken: owner.refreshToken });
    expect(res.status).toBe(204);
    expect((await api().get("/api/auth/me").set(owner.auth)).status).toBe(401);
    expect((await api().get("/api/devices").set(owner.auth)).status).toBe(401);
    expect((await api().post("/api/auth/refresh").send({ refreshToken: owner.refreshToken })).status).toBe(401);

    const otherMe = await api().get("/api/auth/me").set("Authorization", `Bearer ${other.body.accessToken}`);
    expect(otherMe.status).toBe(200);
  });

  it("is quiet about bad or repeated tokens", async () => {
    const owner = await registerOwner();
    expect((await api().post("/api/auth/logout").send({ refreshToken: "garbage" })).status).toBe(204);
    expect((await api().post("/api/auth/logout").send({ refreshToken: owner.refreshToken })).status).toBe(204);
    expect((await api().post("/api/auth/logout").send({ refreshToken: owner.refreshToken })).status).toBe(204);
  });

  it("logout-all ends every session of the account only", async () => {
    const owner = await registerOwner();
    const second = await api().post("/api/auth/login").send({ email: owner.email, password: "correct horse battery" });
    const stranger = await registerOwner();

    expect((await api().post("/api/auth/logout-all").set(owner.auth)).status).toBe(204);
    expect((await api().get("/api/auth/me").set(owner.auth)).status).toBe(401);
    expect((await api().get("/api/auth/me").set("Authorization", `Bearer ${second.body.accessToken}`)).status).toBe(401);
    expect((await api().get("/api/auth/me").set(stranger.auth)).status).toBe(200);
  });
});
