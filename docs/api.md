# API Contract (v0 draft)

Base URL: `/api`. All bodies are JSON.

## Auth (owner)
| Method | Path             | Body                    | Returns                         |
|--------|------------------|-------------------------|---------------------------------|
| POST   | `/auth/register` | `{ email, password }`   | `{ accessToken, refreshToken }` |
| POST   | `/auth/login`    | `{ email, password }`   | `{ accessToken, refreshToken }` |
| POST   | `/auth/refresh`  | `{ refreshToken }`      | `{ accessToken, refreshToken }` |

Owner endpoints require `Authorization: Bearer <accessToken>`.

## Devices (owner)
| Method | Path                     | Notes |
|--------|--------------------------|-------|
| POST   | `/devices`               | `{ imei, name, model, os, androidVersion }` → device + `{ enrollmentCode, expiresAt }` |
| GET    | `/devices`               | Devices owned by the caller |
| GET    | `/devices/:id`           | 404 if not owned by caller |
| POST   | `/devices/:id/enrollment-code` | Issue a new code (if the old one expired) |
| POST   | `/devices/:id/locate`    | Creates LOCATE command, sends FCM → `{ commandId }` |
| POST   | `/devices/:id/alarm`     | `{ action: "start" \| "stop" }` → `{ commandId }` |
| GET    | `/devices/:id/commands/:commandId` | Command status |
| GET    | `/devices/:id/locations` | `?limit=50` location history |

## Device (Android app)
| Method | Path                 | Auth                  | Body |
|--------|----------------------|-----------------------|------|
| POST   | `/enroll`            | none (code is secret) | `{ code, fcmToken, fingerprint }` → `{ deviceId, deviceToken }` |
| POST   | `/heartbeat`         | `Bearer <deviceToken>` | `{ battery?, fcmToken? }` |
| POST   | `/location`          | `Bearer <deviceToken>` | `{ commandId?, lat, lng, accuracy, capturedAt }` |
| POST   | `/commands/:id/ack`  | `Bearer <deviceToken>` | `{ status: "DELIVERED" \| "DONE" \| "FAILED", error? }` |

## FCM data message (server → device)
```json
{ "type": "LOCATE" | "ALARM_START" | "ALARM_STOP", "commandId": "<uuid>" }
```

## Rules
- Enrollment codes are single-use with a short TTL (default 15 min).
- Device tokens are scoped to one device and work only on device endpoints.
- Owner endpoints check `device.ownerId === caller.id`.
- Rate-limit `/auth/*`, `/enroll`, and command endpoints.
