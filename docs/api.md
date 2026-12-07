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
|✅| GET   | `/auth/me`       | (owner token)         | `{ user }` |

- `user` = `{ id, email }`. Email is stored lowercased; password must be 8–128 characters.
- Access tokens last 15 min and refresh tokens 30 days (`ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL`).
- Owner endpoints require `Authorization: Bearer <accessToken>`.

## Devices (owner)
| | Method | Path | Notes |
|-|--------|------|-------|
|✅| POST | `/devices` | `{ imei, name, model, os, androidVersion }` → 201 `{ device, enrollment }` · 409 `DEVICE_EXISTS` |
|✅| GET  | `/devices` | `{ devices: [...] }`, only the caller's |
|✅| GET  | `/devices/:id` | `{ device }` · 404 if not the caller's |
|✅| POST | `/devices/:id/enrollment-code` | 201 `{ enrollment }`, replaces any unused code |
|⏳| POST | `/devices/:id/locate` | Creates LOCATE command, sends FCM → `{ commandId }` |
|⏳| POST | `/devices/:id/alarm` | `{ action: "start" \| "stop" }` → `{ commandId }` |
|⏳| GET  | `/devices/:id/commands/:commandId` | Command status |
|⏳| GET  | `/devices/:id/locations` | `?limit=50` location history |

- `imei`: 15 digits with a valid Luhn check digit; spaces and dashes are stripped.
- `enrollment` = `{ code: "K7QM-4XPD", expiresAt }`. Codes use `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (no 0/O/1/I/L).
- `device` = `{ id, imei, name, model, os, androidVersion, status, connection, lastSeenAt, lastLocation, createdAt }`
  - `status`: `PENDING` | `ACTIVE` | `DISABLED`
  - `connection`: `PENDING` | `ONLINE` | `OFFLINE` | `DISABLED`. A device is `ONLINE` when `ACTIVE` with a heartbeat in the last `HEARTBEAT_ONLINE_WINDOW_MINUTES` (default 20).

## Device (Android app)
| | Method | Path | Auth | Body → Returns |
|-|--------|------|------|----------------|
|✅| POST | `/enroll` | none (the code is the secret) | `{ code, fcmToken, fingerprint }` → `{ deviceId, deviceName, deviceToken }` · 400 `INVALID_ENROLLMENT_CODE` |
|✅| POST | `/heartbeat` | `Bearer <deviceToken>` | `{ fcmToken? }` → 204 |
|⏳| POST | `/location` | `Bearer <deviceToken>` | `{ commandId?, lat, lng, accuracy, capturedAt }` |
|⏳| POST | `/commands/:id/ack` | `Bearer <deviceToken>` | `{ status: "DELIVERED" \| "DONE" \| "FAILED", error? }` |

- `/enroll` accepts the code in any case, with or without the dash.
- The portal's QR code encodes `theftlock://enroll?code=K7QM-4XPD`. The app reads the `code` parameter and sends it to `/enroll`.
- The app must store `deviceToken`; it is shown only once and the server keeps only its SHA-256 hash.
- Enrolling again with a new code (e.g. after reinstalling) issues a new token and invalidates the old one.

## FCM data message (server → device) ⏳
```json
{ "type": "LOCATE" | "ALARM_START" | "ALARM_STOP", "commandId": "<uuid>" }
```

## Rules
- Enrollment codes are single-use with a 15-minute TTL (`ENROLLMENT_CODE_TTL_MINUTES`). If two requests use the same code at once, only one succeeds.
- Unknown, used, replaced and expired codes all get the same error, so the response doesn't reveal whether a code ever existed.
- Device tokens work only on device endpoints, and owner tokens only on owner endpoints.
- A device belonging to another account returns 404, not 403.
- Login gives the same error and takes about the same time for an unknown email and a wrong password.
- Rate limits per IP: `/auth/*` 20 per 15 min, `/enroll` 10 per 15 min. ⏳ command endpoints.
