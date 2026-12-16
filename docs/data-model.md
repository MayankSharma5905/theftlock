# Data Model

The source of truth is [`server/prisma/schema.prisma`](../server/prisma/schema.prisma).

- **User**: owner account (email, password hash).
- **Device**: belongs to one User. Holds the details entered in the portal (IMEI, name, model, OS, Android version), `status` (PENDING → ACTIVE), the FCM token, a hash of the device token, `lastSeenAt`, the last known location, and `trackingUntil` (live tracking is on until then).
  - The portal shows *Online* when `status = ACTIVE` and `lastSeenAt` is within the heartbeat window, and *Offline* otherwise.
- **EnrollmentCode**: single-use code bound to a Device, with `expiresAt` and `usedAt`.
- **Command**: LOCATE / ALARM_START / ALARM_STOP / LOCK / TRACK_START / TRACK_STOP sent to a Device. LOCK also stores the message and phone number to show. Status moves PENDING → SENT → DELIVERED → DONE or FAILED.
- **LocationReport**: one location fix, optionally linked to the Command that requested it (routine reports have none). Deleted after `LOCATION_RETENTION_DAYS` (default 30).
