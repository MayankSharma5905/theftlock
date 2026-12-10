import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import type { CommandType } from "../generated/prisma/client.js";

export interface PushMessage {
  type: CommandType;
  commandId: string;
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
        await getMessaging(firebaseApp()).send({
          token: fcmToken,
          // Data-only message: the app handles it itself, even in the background.
          data: { type: message.type, commandId: message.commandId },
          android: {
            // High priority is what lets the message wake a phone that is in Doze.
            priority: "high",
            ttl: ttlSeconds * 1000,
          },
        });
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
