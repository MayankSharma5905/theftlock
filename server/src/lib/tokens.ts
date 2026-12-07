import { createHash, randomBytes } from "node:crypto";
import jwt, { type SignOptions } from "jsonwebtoken";
import { config } from "../config.js";

type TokenKind = "access" | "refresh";

interface OwnerClaims {
  sub: string;
  typ: TokenKind;
}

function secretFor(kind: TokenKind) {
  return kind === "access" ? config.JWT_ACCESS_SECRET : config.JWT_REFRESH_SECRET;
}

function sign(userId: string, kind: TokenKind) {
  const expiresIn = (kind === "access" ? config.ACCESS_TOKEN_TTL : config.REFRESH_TOKEN_TTL) as SignOptions["expiresIn"];
  return jwt.sign({ typ: kind }, secretFor(kind), {
    subject: userId,
    expiresIn,
    algorithm: "HS256",
  });
}

export function issueOwnerTokens(userId: string) {
  return {
    accessToken: sign(userId, "access"),
    refreshToken: sign(userId, "refresh"),
  };
}

/** Returns the user id, or null if the token is invalid, expired, or of the wrong kind. */
export function verifyOwnerToken(token: string, kind: TokenKind): string | null {
  try {
    const claims = jwt.verify(token, secretFor(kind), { algorithms: ["HS256"] }) as OwnerClaims;
    if (claims.typ !== kind || typeof claims.sub !== "string") return null;
    return claims.sub;
  } catch {
    return null;
  }
}

/** Opaque random token for devices. Only its hash is stored. */
export function newDeviceToken() {
  return randomBytes(32).toString("base64url");
}

export function hashDeviceToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}
