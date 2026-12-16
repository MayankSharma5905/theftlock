import { config } from "./config.js";
import { createApp } from "./app.js";
import { prisma } from "./db.js";
import { purgeOldLocations } from "./services/commandService.js";

const server = createApp().listen(config.PORT, () => {
  console.log(`TheftLock API listening on http://localhost:${config.PORT}`);
});

// Phones report their position every 15 minutes, so old history is cleared at start-up and once a day.
function purge() {
  purgeOldLocations().then(
    (count) => count > 0 && console.log(`Deleted ${count} old location reports`),
    (err) => console.error("Couldn't delete old location reports:", err),
  );
}
purge();
setInterval(purge, 24 * 60 * 60_000).unref();

// On a deploy or Ctrl+C: stop taking new requests, let running ones finish, then close the database.
let stopping = false;
function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`${signal} received, shutting down…`);
  const force = setTimeout(() => process.exit(1), 10_000);
  force.unref();
  server.close(() => {
    void prisma.$disconnect().finally(() => process.exit(0));
  });
  server.closeIdleConnections();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
