import { testDatabaseUrl } from "./testDatabase.js";

// Runs before each test file imports the app. dotenv never overrides
// variables that are already set, so these win over .env.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = testDatabaseUrl();
process.env.JWT_ACCESS_SECRET = "test-access-secret-0123456789abcdefghijklmnop";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret-0123456789abcdefghijklmno";
