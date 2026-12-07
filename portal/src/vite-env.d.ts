/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Where owners download the Android app. Leave unset until an APK is published. */
  readonly VITE_APK_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
