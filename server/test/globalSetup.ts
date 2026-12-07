import { execSync } from "node:child_process";
import { testDatabaseUrl } from "./testDatabase.js";

/** Creates the test database if needed and applies all migrations. */
export default function setup() {
  execSync("npx prisma migrate deploy", {
    env: { ...process.env, DATABASE_URL: testDatabaseUrl() },
    stdio: "pipe",
  });
}
