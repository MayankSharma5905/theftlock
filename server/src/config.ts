import dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ quiet: true });

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
  JWT_REFRESH_SECRET: z.string().min(32, "JWT_REFRESH_SECRET must be at least 32 characters"),
  ACCESS_TOKEN_TTL: z.string().default("15m"),
  REFRESH_TOKEN_TTL: z.string().default("30d"),
  ENROLLMENT_CODE_TTL_MINUTES: z.coerce.number().int().positive().default(15),
  HEARTBEAT_ONLINE_WINDOW_MINUTES: z.coerce.number().int().positive().default(20),
  CORS_ORIGIN: z.string().default("http://localhost:5173"),
  /** Folder with the built portal (portal/dist). When set, this server also serves the website. */
  PORTAL_DIR: z.string().optional(),
  /** Firebase service-account JSON, used to send push messages. */
  GOOGLE_APPLICATION_CREDENTIALS: z.string().default("./firebase-service-account.json"),
  /** How long a Locate/Alarm command stays valid if the phone hasn't answered. */
  COMMAND_TTL_SECONDS: z.coerce.number().int().min(30).max(86_400).default(600),
  /** Live tracking switches itself off after this long, to spare the phone's battery. */
  TRACKING_MAX_HOURS: z.coerce.number().positive().max(24 * 7).default(24),
  /** Location history older than this is deleted. A device's last known location is always kept. */
  LOCATION_RETENTION_DAYS: z.coerce.number().int().positive().default(30),
  /**
   * Set when running behind a reverse proxy (Nginx, Caddy, a cloud load balancer) so
   * rate limits see the visitor's IP, not the proxy's: the number of proxies ("1"),
   * or Express names/subnets ("loopback"). Leave unset when clients connect directly.
   */
  TRUST_PROXY: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? undefined : /^\d+$/.test(v) ? Number(v) : v)),
});

const parsed = EnvSchema.safeParse(process.env);
if (!parsed.success) {
  const problems = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
  throw new Error(`Invalid environment configuration:\n${problems}`);
}

if (parsed.data.JWT_ACCESS_SECRET === parsed.data.JWT_REFRESH_SECRET) {
  throw new Error("JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different");
}

export const config = parsed.data;
