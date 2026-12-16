// AGP 9 compiles Kotlin itself (built-in Kotlin), so no separate Kotlin plugin is applied.
plugins {
    id("com.android.application") version "9.2.1" apply false
    id("com.google.gms.google-services") version "4.6.0" apply false
}
