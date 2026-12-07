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

// Verified against when the email doesn't exist, so a login for an unknown
// email takes as long as one with a wrong password (no account enumeration by timing).
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= argon2.hash("theftlock-timing-equalizer"));

export async function register(email: string, password: string) {
  const passwordHash = await argon2.hash(password);
  try {
    const user = await prisma.user.create({
      data: { email, passwordHash },
      select: { id: true, email: true },
    });
    return { user, ...issueOwnerTokens(user.id) };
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
  return { user: { id: user.id, email: user.email } satisfies PublicUser, ...issueOwnerTokens(user.id) };
}

export async function refresh(refreshToken: string) {
  const userId = verifyOwnerToken(refreshToken, "refresh");
  if (!userId) throw unauthorized("Invalid or expired refresh token");
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!user) throw unauthorized("Invalid or expired refresh token");
  return issueOwnerTokens(user.id);
}

export async function getUser(userId: string): Promise<PublicUser> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true } });
  if (!user) throw unauthorized();
  return user;
}
