# API Contract (v0)

Base URL: `/api`. All bodies are JSON. Status column: ✅ built, ⏳ planned.

Errors always look like:
```json
{ "error": { "code": "VALIDATION_FAILED", "message": "…", "details": [{ "path": "imei", "message": "…" }] } }
```
`details` is only present for `VALIDATION_FAILED`.

## Auth (owner)
| | Method | Path             | Body                  | Returns |
|-|--------|------------------|-----------------------|---------|
|✅| POST  | `/auth/register` | `{ email, password }` | 201 `{ user, accessToken, refreshToken }` · 409 `EMAIL_TAKEN` |
|✅| POST  | `/auth/login`    | `{ email, password }` | `{ user, accessToken, refreshToken }` · 401 |
|✅| POST  | `/auth/refresh`  | `{ refreshToken }`    | `{ accessToken, refreshToken }` · 401 |
|✅| POST  | `/auth/logout`   | `{ refreshToken }`    | 204, always (even for a bad or already-ended token) |
|✅| POST  | `/auth/logout-all` | (owner token)       | 204. Ends every session of the account |
|✅| GET   | `/auth/me`       | (owner token)         | `{ user }` |

- `user` = `{ id, email }`. Email is stored lowercased; password must be 8–128 characters.
- Access tokens last 15 min and refresh tokens 30 days (`ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL`).
- Owner endpoints require `Authorization: Bearer <accessToken>`.
- Sessions: every sign-in is a row in `Session`, and both tokens carry its id (`sid`).
  - An access token is refused as soon as its session ends (logout, refresh, expiry), not only when the token expires.
  - Refresh **rotates**: it ends the old session and returns tokens for a new one. The old refresh token then gets 401.
  - If an already-rotated refresh token is used more than 30 s after its rotation, someone else has a copy: **every** session of that account is ended. (Within 30 s it is just two tabs racing, and only that request is refused.)

## Devices (owner)
| | Method | Path | Notes |
|-|--------|------|-------|
|✅| POST | `/devices` | `{ imei, name, model, os, androidVersion }` → 201 `{ device, enrollment }` · 409 `DEVICE_EXISTS` |
|✅| GET  | `/devices` | `{ devices: [...] }`, only the caller's |
|✅| GET  | `/devices/:id` | `{ device }` · 404 if not the caller's |
|✅| POST | `/devices/:id/enrollment-code` | 201 `{ enrollment }`, replaces any unused code |
|✅| POST | `/devices/:id/locate` | 201 `{ command }` · 409 `DEVICE_NOT_ENROLLED` |
|✅| POST | `/devices/:id/alarm` | `{ action: "start" \| "stop" }` → 201 `{ command }` · 409 `DEVICE_NOT_ENROLLED` |
|✅| POST | `/devices/:id/tracking` | `{ action: "start" \| "stop" }` → 201 `{ command, trackingUntil }` · 409 `DEVICE_NOT_ENROLLED` |
|✅| POST | `/devices/:id/lock` | `{ message, phone }` → 201 `{ command }` · 409 `DEVICE_NOT_ENROLLED` |
|✅| GET  | `/devices/:id/commands` | `?limit=20` (max 100), newest first → `{ commands }` |
|✅| GET  | `/devices/:id/commands/:commandId` | `{ command }`. Poll this to follow a Locate/Alarm |
|✅| GET  | `/devices/:id/locations` | `?limit=50` (max 500), newest first → `{ locations }` |

- `imei`: 15 digits with a valid Luhn check digit; spaces and dashes are stripped.
- `enrollment` = `{ code: "K7QM-4XPD", expiresAt }`. Codes use `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (no 0/O/1/I/L).
- `device` = `{ id, imei, name, model, os, androidVersion, status, connection, lastSeenAt, lastLocation, battery, trackingUntil, createdAt }`
  - `trackingUntil`: live tracking is on until this time, else `null`.
  - `status`: `PENDING` | `ACTIVE` | `DISABLED`
  - `connection`: `PENDING` | `ONLINE` | `OFFLINE` | `DISABLED`. A device is `ONLINE` when `ACTIVE` with a heartbeat in the last `HEARTBEAT_ONLINE_WINDOW_MINUTES` (default 20).
  - `battery`: `{ level, charging, updatedAt }` as the phone last reported it, else `null`. `level` is 0–100; `charging` means plugged in. Only as fresh as `updatedAt`: the phone sends it with each heartbeat (about every 15 min), location and ack.
- `command` = `{ id, type, status, error, createdAt, updatedAt, location, lock }`
  - `type`: `LOCATE` | `ALARM_START` | `ALARM_STOP` | `LOCK` | `TRACK_START` | `TRACK_STOP`
  - `status`: `PENDING` → `SENT` → `DELIVERED` → `DONE` or `FAILED`. Shown as `EXPIRED` if still open after `COMMAND_TTL_SECONDS` (default 600).
  - `error`: a readable reason when `FAILED` (push couldn't reach the phone, or the phone reported a problem).
  - `location`: for `LOCATE`, the newest fix the phone sent for it, else `null`.
  - `lock`: for `LOCK`, the `{ message, phone }` the phone shows, else `null`.
- `/tracking`: while on, the phone posts `/location` about every minute when moving (every 5 min when still). It switches itself off after `TRACKING_MAX_HOURS` (default 24); starting again renews it. It is stored on the device, so it takes effect at the phone's next check-in even if the command ends up `FAILED` or `EXPIRED`.
- `/lock`: `message` is 1–200 characters; `phone` is 6–15 digits with an optional `+` (spaces, dots, dashes and parentheses are stripped; `*` and `#` are refused). The phone locks and shows both over its lock screen, until it is unlocked with its own PIN. `FAILED` can mean it locked but something was missing (no PIN, message not shown, calls not allowed); `error` says which.
- A failed push still returns 201 with the command marked `FAILED`, so the portal can show why.
- Network-type push failures (timeouts, Firebase busy) are retried once after 1.5 s, unless the first attempt already took over 10 s. A dead push token is not retried. A duplicate delivery is harmless: the app ignores a command ID it has already run.
- `location` = `{ id, lat, lng, accuracy, capturedAt, receivedAt, commandId }`

## Device (Android app)
| | Method | Path | Auth | Body → Returns |
|-|--------|------|------|----------------|
|✅| POST | `/enroll` | none (the code is the secret) | `{ code, fcmToken, fingerprint }` → `{ deviceId, deviceName, deviceToken }` · 400 `INVALID_ENROLLMENT_CODE` |
|✅| POST | `/heartbeat` | `Bearer <deviceToken>` | `{ fcmToken?, battery? }` → `{ trackingUntil }` |
|✅| POST | `/location` | `Bearer <deviceToken>` | `{ commandId?, lat, lng, accuracy?, capturedAt, battery? }` → 201 `{ location, trackingUntil }` |
|✅| GET  | `/commands/pending` | `Bearer <deviceToken>` | → `{ commands: [{ id, type, createdAt, lock? }] }`, oldest first |
|✅| POST | `/commands/:id/ack` | `Bearer <deviceToken>` | `{ status: "DELIVERED" \| "DONE" \| "FAILED", error?, battery? }` → 204 |

- `battery` = `{ level: 0–100 integer, charging: boolean }`, optional on `/heartbeat`, `/location` and `/commands/:id/ack`. Updates the device's battery when present; leaving it out keeps the last value.
- `trackingUntil` in a reply is the current live-tracking state (a time, or `null` for off). The app follows it, which corrects a missed or late push.
- `/enroll` accepts the code in any case, with or without the dash.
- The portal's QR code encodes `theftlock://enroll?code=K7QM-4XPD`. The app reads the `code` parameter and sends it to `/enroll`.
- The app must store `deviceToken`; it is shown only once and the server keeps only its SHA-256 hash.
- Enrolling again with a new code (e.g. after reinstalling) issues a new token and invalidates the old one.
- `/location`: `capturedAt` is an ISO 8601 time with offset (e.g. `2026-12-10T09:30:00Z`), at most 5 min in the future. Sending `commandId` of a `LOCATE` command marks it `DONE`. A fix older than the device's last location is kept in history but doesn't replace the last location.
- The app also posts `/location` without a `commandId`: with each heartbeat (about every 15 min), when the battery runs low, during live tracking, and when location is switched back on after a failed Locate.
- Location history is deleted after `LOCATION_RETENTION_DAYS` (default 30). The device's `lastLocation` is kept.
- `/commands/:id/ack`: status only moves forward, so repeated or late acks are safe. Send `DELIVERED` on receiving the push, then `DONE` or `FAILED` (with `error`, e.g. "Location permission denied"). For `LOCATE`, posting the location is enough to finish it.
- `/commands/pending`: call on app start-up and after reconnecting, in case a push message was lost. Lists commands that were sent, not yet acknowledged, and not expired.

## FCM data message (server → device)
```json
{ "type": "LOCATE" | "ALARM_START" | "ALARM_STOP" | "TRACK_START" | "TRACK_STOP", "commandId": "<uuid>" }
{ "type": "LOCK", "commandId": "<uuid>", "message": "…", "phone": "+919876543210" }
```
Data-only, Android priority `high` (so it can wake a phone in Doze), TTL `COMMAND_TTL_SECONDS`.

## Rules
- Enrollment codes are single-use with a 15-minute TTL (`ENROLLMENT_CODE_TTL_MINUTES`). If two requests use the same code at once, only one succeeds.
- Unknown, used, replaced and expired codes all get the same error, so the response doesn't reveal whether a code ever existed.
- Device tokens work only on device endpoints, and owner tokens only on owner endpoints.
- A device belonging to another account returns 404, not 403.
- Login gives the same error and takes about the same time for an unknown email and a wrong password.
- Rate limits per IP: `/auth/login` + `/auth/register` 20 per 15 min, `/auth/refresh` + `/auth/logout` 120 per 15 min, `/enroll` 10 per 15 min. Per owner account: `locate` + `alarm` + `lock` + `tracking` together 30 per 10 min. Behind a reverse proxy set `TRUST_PROXY` (e.g. `1`) so these see the visitor's IP.
