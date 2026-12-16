import express from "express";
import cors from "cors";
import helmet from "helmet";
import { config } from "./config.js";
import { servePortal } from "./lib/portal.js";
import { errorHandler, notFoundHandler } from "./lib/errors.js";
import { requireOwner } from "./middleware/auth.js";
import { createLimiters } from "./middleware/rateLimit.js";
import { createAuthRouter } from "./routes/auth.js";
import { createDeviceRouter } from "./routes/device.js";
import { createDevicesRouter } from "./routes/devices.js";
import { createFcmSender, type PushSender } from "./services/push.js";

export interface AppOptions {
  /** Defaults to on everywhere except NODE_ENV=test. */
  rateLimit?: boolean;
  /** Defaults to Firebase Cloud Messaging. Tests pass a fake. */
  push?: PushSender;
}

export function createApp(options: AppOptions = {}) {
  const limiters = createLimiters(options.rateLimit ?? config.NODE_ENV !== "test");
  const push = options.push ?? createFcmSender(config.GOOGLE_APPLICATION_CREDENTIALS);

  const app = express();
  app.disable("x-powered-by");
  if (config.TRUST_PROXY !== undefined) app.set("trust proxy", config.TRUST_PROXY);
  app.use(
    helmet({
      contentSecurityPolicy: {
        // The portal's map tiles come from OpenStreetMap.
        directives: { "img-src": ["'self'", "data:", "https://tile.openstreetmap.org"] },
      },
      // OpenStreetMap refuses tile requests without a Referer. This sends only the site's address, not the page.
      referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    }),
  );
  app.use(cors({ origin: config.CORS_ORIGIN }));
  app.use(express.json({ limit: "100kb" }));

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  // Portal (owner) routes
  app.use("/api/auth", createAuthRouter(limiters));
  app.use("/api/devices", requireOwner, createDevicesRouter(push, limiters.commands));

  // Android app routes: /api/enroll, /api/heartbeat, /api/location, /api/commands/*
  app.use("/api", createDeviceRouter(limiters.enroll));

  if (config.PORTAL_DIR) servePortal(app, config.PORTAL_DIR);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
