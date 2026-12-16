import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import type { CommandType } from "../generated/prisma/client.js";

/** What a locked phone shows, and the only number it can call. */
export interface LockInfo {
  message: string;
  phone: string;
}

export interface PushMessage {
  type: CommandType;
  commandId: string;
  /** Set for LOCK. */
  lock?: LockInfo;
}

/** Sends a wake-up message to one phone. Swappable so tests don't need Firebase. */
export interface PushSender {
  send(fcmToken: string, message: PushMessage, ttlSeconds: number): Promise<void>;
}

/** A send that failed in a way worth showing to the owner. */
export class PushError extends Error {
  constructor(
    message: string,
    /** True when the phone's push token is no longer valid (e.g. the app was uninstalled). */
    public readonly tokenInvalid = false,
  ) {
    super(message);
  }
}

const INVALID_TOKEN_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "messaging/invalid-argument",
  "messaging/mismatched-credential",
]);

/** Errors that usually clear up within seconds: a network blip or a busy Firebase. */
const TRANSIENT_CODES = new Set([
  "app/network-error",
  "app/network-timeout",
  "messaging/internal-error",
  "messaging/server-unavailable",
  "messaging/unknown-error",
]);

export function isTransientPushError(err: unknown) {
  const code = (err as { code?: unknown })?.code;
  // No Firebase code at all means the request never got an answer (DNS, socket reset…).
  return typeof code !== "string" || TRANSIENT_CODES.has(code);
}

export interface RetryOptions {
  /** Wait before the second attempt. */
  delayMs?: number;
  /** Don't retry if the first attempt already took this long; the owner is waiting on the response. */
  maxFirstAttemptMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** Runs `attempt`, and once more after a short pause if it failed with a transient error. */
export async function withOneRetry<T>(attempt: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const { delayMs = 1500, maxFirstAttemptMs = 10_000, now = Date.now } = opts;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const started = now();
  try {
    return await attempt();
  } catch (err) {
    if (!isTransientPushError(err) || now() - started > maxFirstAttemptMs) throw err;
    console.warn("FCM send failed, retrying once:", (err as { code?: string }).code ?? (err as Error).message);
    await sleep(delayMs);
    return attempt();
  }
}

/** Firebase Cloud Messaging sender. Firebase is set up on first use, so the server starts without it. */
export function createFcmSender(credentialsPath: string): PushSender {
  const fullPath = resolve(credentialsPath);
  // One Firebase app per credentials file, reused if createApp() is called again.
  const appName = `theftlock-push:${fullPath}`;
  let app: App | undefined;

  function firebaseApp() {
    if (app) return app;
    app = getApps().find((a) => a.name === appName);
    if (app) return app;
    let serviceAccount: object;
    try {
      serviceAccount = JSON.parse(readFileSync(fullPath, "utf8"));
    } catch (err) {
      console.error(`Could not read Firebase credentials at ${fullPath}:`, (err as Error).message);
      throw new PushError("Push messaging isn't set up on the server");
    }
    app = initializeApp({ credential: cert(serviceAccount) }, appName);
    return app;
  }

  return {
    async send(fcmToken, message, ttlSeconds) {
      try {
        const messaging = getMessaging(firebaseApp());
        await withOneRetry(() =>
          messaging.send({
            token: fcmToken,
            // Data-only message: the app handles it itself, even in the background.
            data: { type: message.type, commandId: message.commandId, ...message.lock },
            android: {
              // High priority is what lets the message wake a phone that is in Doze.
              priority: "high",
              ttl: ttlSeconds * 1000,
            },
          }),
        );
      } catch (err) {
        if (err instanceof PushError) throw err;
        const code = (err as { code?: string }).code ?? "";
        if (INVALID_TOKEN_CODES.has(code)) {
          throw new PushError("The phone can't be reached. The app may have been uninstalled or needs to reconnect.", true);
        }
        console.error("FCM send failed:", code, (err as Error).message);
        throw new PushError("Couldn't send the command to the phone. Try again shortly.");
      }
    },
  };
}
