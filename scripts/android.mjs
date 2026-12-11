// Builds the debug app and installs it on the connected device/emulator.
// Uses JAVA_HOME if set, otherwise falls back to Android Studio's bundled JDK.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const androidDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "android");
const isWin = process.platform === "win32";
const env = { ...process.env };

if (!env.JAVA_HOME) {
  const candidates = isWin
    ? ["C:\\Program Files\\Android\\Android Studio\\jbr"]
    : ["/Applications/Android Studio.app/Contents/jbr/Contents/Home", "/opt/android-studio/jbr"];
  const jbr = candidates.find((p) => existsSync(p));
  if (jbr) env.JAVA_HOME = jbr;
}

const task = process.argv[2] ?? ":app:installDebug";
const gradlew = path.join(androidDir, isWin ? "gradlew.bat" : "gradlew");
const result = isWin
  ? spawnSync("cmd.exe", ["/d", "/c", gradlew, task], { cwd: androidDir, env, stdio: "inherit" })
  : spawnSync(gradlew, [task], { cwd: androidDir, env, stdio: "inherit" });
process.exit(result.status ?? 1);
