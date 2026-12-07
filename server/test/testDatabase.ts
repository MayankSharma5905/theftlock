import { readFileSync } from "node:fs";
import dotenv from "dotenv";

/**
 * Tests use their own database so they never touch development data.
 * Uses TEST_DATABASE_URL if set; otherwise DATABASE_URL from .env with
 * the database name changed to "<name>_test".
 */
export function testDatabaseUrl() {
  const fromEnv = process.env.TEST_DATABASE_URL;
  const base = fromEnv ?? dotenv.parse(readFileSync(".env")).DATABASE_URL;
  if (!base) throw new Error("Set DATABASE_URL in .env (or TEST_DATABASE_URL) to run the tests");

  const url = new URL(base);
  if (!fromEnv) url.pathname = `${url.pathname.replace(/_test$/, "")}_test`;
  if (!url.pathname.endsWith("_test")) {
    throw new Error(`Refusing to run tests against "${url.pathname.slice(1)}": the database name must end in _test`);
  }
  return url.toString();
}
