import { createHash, randomBytes } from "node:crypto";
import jwt, { type SignOptions } from "jsonwebtoken";
import { config } from "../config.js";

type TokenKind = "access" | "refresh";

interface OwnerClaims {
  sub: string;
  typ: TokenKind;
  /** Session id: lets the server revoke the tokens before they expire. */
  sid: string;
  exp: number;
}

export interface OwnerToken {
  userId: string;
  sessionId: string;
}

function secretFor(kind: TokenKind) {
  return kind === "access" ? config.JWT_ACCESS_SECRET : config.JWT_REFRESH_SECRET;
}

function sign(userId: string, sessionId: string, kind: TokenKind) {
  const expiresIn = (kind === "access" ? config.ACCESS_TOKEN_TTL : config.REFRESH_TOKEN_TTL) as SignOptions["expiresIn"];
  return jwt.sign({ typ: kind, sid: sessionId }, secretFor(kind), {
    subject: userId,
    expiresIn,
    algorithm: "HS256",
  });
}

/** Tokens for one session, plus when the refresh token (and so the session) expires. */
export function issueOwnerTokens(userId: string, sessionId: string) {
  const refreshToken = sign(userId, sessionId, "refresh");
  const { exp } = jwt.decode(refreshToken) as OwnerClaims;
  return {
    accessToken: sign(userId, sessionId, "access"),
    refreshToken,
    expiresAt: new Date(exp * 1000),
  };
}

/** Null if the token is invalid, expired, or of the wrong kind. Does not check revocation. */
export function verifyOwnerToken(token: string, kind: TokenKind): OwnerToken | null {
  try {
    const claims = jwt.verify(token, secretFor(kind), { algorithms: ["HS256"] }) as OwnerClaims;
    if (claims.typ !== kind || typeof claims.sub !== "string" || typeof claims.sid !== "string") return null;
    return { userId: claims.sub, sessionId: claims.sid };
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
