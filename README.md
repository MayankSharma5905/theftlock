# TheftLock

Device recovery system for phones you own: register a device in the web portal, install the Android app, and if the phone is lost, locate it, follow it live, sound an alarm, or lock it with a message and a number to call.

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

End-to-end API check with the Postman CLI (plays both the owner and the phone; uses the test database and a fake push sender):
```sh
npm run e2e:server          # terminal 1: API on :4100
npm run e2e                 # terminal 2: runs postman/theftlock-e2e.postman_collection.json
```

In production: run behind HTTPS, set `NODE_ENV=production`, a real `CORS_ORIGIN`, and `TRUST_PROXY=1` if a reverse proxy sits in front. Apply migrations with `npx prisma migrate deploy`.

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
If the network blocks phone-to-PC traffic (common on phone hotspots), use the USB cable instead:
`adb reverse tcp:4000 tcp:4000` and `theftlock.apiBaseUrl=http\://127.0.0.1\:4000/api/`.

**Release builds** need HTTPS and a signing key:
1. In `android/local.properties`: `theftlock.releaseApiBaseUrl=https\://your-server/api/`. The build stops without it.
2. Create a key once and keep it safe (losing it means users can't update the app):
   ```sh
   keytool -genkeypair -v -keystore theftlock-release.jks -alias theftlock -keyalg RSA -keysize 4096 -validity 10000
   ```
3. Create `android/keystore.properties` (gitignored):
   ```properties
   storeFile=theftlock-release.jks
   storePassword=...
   keyAlias=theftlock
   keyPassword=...
   ```
4. `./gradlew :app:assembleRelease` → `app/build/outputs/apk/release/app-release.apk`.

Built with Gradle 9.4.1 and AGP 9.2.1. Newer AGP versions need Gradle 9.5+.

## Deployment (Render)
[`render.yaml`](render.yaml) runs everything as one web service plus PostgreSQL: the server also serves the built portal, so both share one HTTPS address. Every push to the `production` branch deploys.

1. Render dashboard → New → Blueprint → this repo, branch `production`.
2. In the service's Environment page, add a Secret File named `firebase-service-account.json` with the Firebase key. Without it, commands can't reach phones.
3. Build the release APK (above) with the service's address as `theftlock.releaseApiBaseUrl`, copy it to `portal/public/theftlock.apk`, set `VITE_APK_URL` to `/theftlock.apk` in `render.yaml`, and push.

Raise `versionCode` in `android/app/build.gradle.kts` for every APK you publish.

The free plan is for trials only: the server sleeps after 15 idle minutes (about a minute to wake), and the **free database expires after 30 days and is deleted 14 days later**, with no backups. Switch both to a paid plan before relying on it.

## Scope
- Visible app: has a launcher icon and a persistent notification. It is not hidden.
- A device is bound only by entering a portal-issued enrollment code on the phone itself.
- Does not survive a factory reset (best-effort persistence, no root).
