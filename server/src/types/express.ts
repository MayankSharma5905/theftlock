import type { Device } from "../generated/prisma/client.js";

declare global {
  namespace Express {
    interface Request {
      /** Set by requireOwner. */
      userId?: string;
      /** Set by requireOwner: the portal session the access token belongs to. */
      sessionId?: string;
      /** Set by requireDevice. */
      device?: Device;
    }
  }
}

export {};
