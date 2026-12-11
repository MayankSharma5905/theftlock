/**
 * API server for the Postman end-to-end run (npm run e2e:server, then npm run e2e).
 * Uses the test database, which it empties first, and a push sender that only
 * logs, so the collection can play the phone's part itself.
 */
import { testDatabaseUrl } from "./testDatabase.js";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = testDatabaseUrl();
process.env.JWT_ACCESS_SECRET ??= "e2e-access-secret-0123456789abcdefghijklmnopq";
process.env.JWT_REFRESH_SECRET ??= "e2e-refresh-secret-0123456789abcdefghijklmnop";

const { createApp } = await import("../src/app.js");
const { prisma } = await import("../src/db.js");

await prisma.$executeRawUnsafe(
  'TRUNCATE "LocationReport", "Command", "EnrollmentCode", "Device", "Session", "User" CASCADE',
);

const port = Number(process.env.E2E_PORT ?? 4100);
const app = createApp({
  push: {
    async send(_token, message) {
      console.log(`[push] ${message.type} ${message.commandId}`);
    },
  },
});
app.listen(port, () => console.log(`E2E API on http://localhost:${port} (database: test)`));
