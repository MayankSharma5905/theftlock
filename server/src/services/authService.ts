import { randomUUID } from "node:crypto";
import argon2 from "argon2";
import { prisma } from "../db.js";
import { conflict, unauthorized } from "../lib/errors.js";
import { issueOwnerTokens, verifyOwnerToken } from "../lib/tokens.js";
import { Prisma } from "../generated/prisma/client.js";

export interface PublicUser {
  id: string;
  email: string;
}

const INVALID_LOGIN = "Invalid email or password";
const SESSION_ENDED = "Your session has ended. Please sign in again.";

/**
 * Two portal tabs can refresh with the same token at the same moment. The
 * loser of that race is not treated as token theft if it arrives this soon
 * after the rotation.
 */
const REUSE_GRACE_MS = 30_000;

// Verified against when the email doesn't exist, so a login for an unknown
// email takes as long as one with a wrong password (no account enumeration by timing).
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= argon2.hash("theftlock-timing-equalizer"));

type Db = Prisma.TransactionClient | typeof prisma;

/** Starts a session and returns its tokens. */
async function startSession(userId: string, db: Db = prisma) {
  const sessionId = randomUUID();
  const { accessToken, refreshToken, expiresAt } = issueOwnerTokens(userId, sessionId);
  await db.session.create({ data: { id: sessionId, userId, expiresAt } });
  return { sessionId, tokens: { accessToken, refreshToken } };
}

export async function register(email: string, password: string) {
  const passwordHash = await argon2.hash(password);
  try {
    return await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { email, passwordHash },
        select: { id: true, email: true },
      });
      const { tokens } = await startSession(user.id, tx);
      return { user, ...tokens };
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw conflict("EMAIL_TAKEN", "An account with this email already exists");
    }
    throw err;
  }
}

export async function login(email: string, password: string) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    await argon2.verify(await getDummyHash(), password);
    throw unauthorized(INVALID_LOGIN);
  }
  if (!(await argon2.verify(user.passwordHash, password))) {
    throw unauthorized(INVALID_LOGIN);
  }
  // Housekeeping: forget this user's sessions that can no longer be used.
  await prisma.session.deleteMany({ where: { userId: user.id, expiresAt: { lt: new Date() } } });
  const { tokens } = await startSession(user.id);
  return { user: { id: user.id, email: user.email } satisfies PublicUser, ...tokens };
}

/**
 * Swaps a refresh token for new tokens and ends the old session. If an
 * already-rotated refresh token comes back later, someone else has a copy of
 * it, so every session of that user is ended.
 */
export async function refresh(refreshToken: string) {
  const claims = verifyOwnerToken(refreshToken, "refresh");
  if (!claims) throw unauthorized("Invalid or expired refresh token");
  const now = new Date();

  const rotated = await prisma.$transaction(async (tx) => {
    // Conditional update: of two requests with the same token, only one wins.
    const { count } = await tx.session.updateMany({
      where: { id: claims.sessionId, userId: claims.userId, revokedAt: null, expiresAt: { gt: now } },
      data: { revokedAt: now },
    });
    if (count === 0) return null;
    const next = await startSession(claims.userId, tx);
    await tx.session.update({ where: { id: claims.sessionId }, data: { replacedBy: next.sessionId } });
    return next.tokens;
  });
  if (rotated) return rotated;

  const old = await prisma.session.findUnique({ where: { id: claims.sessionId } });
  const reused = old?.replacedBy != null && old.revokedAt != null && now.getTime() - old.revokedAt.getTime() > REUSE_GRACE_MS;
  if (reused) {
    console.warn(`Refresh token reuse for user ${claims.userId}; ending all their sessions`);
    await revokeAllSessions(claims.userId);
  }
  throw unauthorized(SESSION_ENDED);
}

/** Ends the session a refresh token belongs to. Quietly does nothing for a bad token. */
export async function logout(refreshToken: string) {
  const claims = verifyOwnerToken(refreshToken, "refresh");
  if (!claims) return;
  await prisma.session.updateMany({
    where: { id: claims.sessionId, userId: claims.userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeAllSessions(userId: string) {
  await prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
}

/** True if the session behind an access token is still live (not logged out, rotated or expired). */
export async function isSessionActive(userId: string, sessionId: string) {
  const session = await prisma.session.findUnique({
    where: { id: sessionId },
    select: { userId: true, revokedAt: true, expiresAt: true },
  });
  return session != null && session.userId === userId && session.revokedAt == null && session.expiresAt > new Date();
}

export async function getUser(userId: string): Promise<PublicUser> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true } });
  if (!user) throw unauthorized();
  return user;
}
