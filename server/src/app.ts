import express from "express";
import cors from "cors";
import helmet from "helmet";

export function createApp() {
  const app = express();
  app.use(helmet());
  app.use(cors({ origin: process.env.CORS_ORIGIN }));
  app.use(express.json({ limit: "100kb" }));

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  // TODO: mount routers under /api
  //   routes/auth.ts     -> /api/auth/*
  //   routes/devices.ts  -> /api/devices/*   (owner JWT)
  //   routes/device.ts   -> /api/enroll, /api/heartbeat, /api/location, /api/commands/:id/ack (device token)

  return app;
}
