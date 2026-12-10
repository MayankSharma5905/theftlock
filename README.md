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
1. Put `google-services.json` (Firebase console, Android app `com.theftlock.app`) in `android/app/`.
2. Tell the debug app where the server is, in `android/local.properties` (use your PC's Wi-Fi IP; the emulator default is `10.0.2.2`):
   ```properties
   theftlock.apiBaseUrl=http\://192.168.x.x\:4000/api/
   ```
   The address can also be changed on the phone's enrollment screen.
3. Build and install (or open `android/` in Android Studio and press Run):
   ```sh
   cd android
   ./gradlew :app:installDebug      # Windows: gradlew.bat; JAVA_HOME = Android Studio's jbr
   ```

The phone and PC must be on the same Wi-Fi, and Windows Firewall must allow Node on port 4000.
Debug builds allow plain HTTP; release builds require HTTPS.

Built with Gradle 9.4.1 and AGP 9.2.1. Newer AGP versions need Gradle 9.5+.

## Scope
- Visible app: has a launcher icon and a persistent notification. It is not hidden.
- A device is bound only by entering a portal-issued enrollment code on the phone itself.
- Does not survive a factory reset (best-effort persistence, no root).
