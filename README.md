# TheftLock

Device recovery system for phones you own: register a device in the web portal, install the Android app, and if the phone is lost, locate it or sound an alarm remotely.

| Directory  | What it is                                         |
|------------|----------------------------------------------------|
| `server/`  | Node API (Express + TypeScript + Prisma/PostgreSQL), FCM sender |
| `portal/`  | React (Vite + TypeScript) owner portal             |
| `android/` | Native Kotlin Android app                          |
| `docs/`    | API contract and data model                        |

## Getting started

### Server
```sh
cd server
cp .env.example .env        # fill in DATABASE_URL, JWT secrets, Firebase creds
npm install
npx prisma generate         # writes the client to src/generated/prisma (gitignored)
npx prisma migrate dev --name init
npm run dev                 # http://localhost:4000/health
npm test                    # uses a separate <db>_test database, created automatically
```

Needs Node 20.19+ (Prisma 7). With nvm: `nvm use 24.21.0`.

### Portal
```sh
cd portal
npm install
npm run dev                 # http://localhost:5173 (proxies /api -> :4000)
```
Optional: copy `.env.example` to `.env` and set `VITE_APK_URL` to show a download link on the enrollment screen.

### Android
Open `android/` in Android Studio. It will offer to generate the Gradle wrapper on first sync.
Add your `google-services.json` (from the Firebase console) to `android/app/` before building.

## Scope
- Visible app: has a launcher icon and a persistent notification. It is not hidden.
- A device is bound only by entering a portal-issued enrollment code on the phone itself.
- Does not survive a factory reset (best-effort persistence, no root).
