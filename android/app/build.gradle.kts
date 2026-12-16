import java.util.Properties

plugins {
    id("com.android.application")
    id("com.google.gms.google-services")
}

fun loadProps(name: String) = Properties().apply {
    val file = rootProject.file(name)
    if (file.exists()) file.inputStream().use { load(it) }
}

// Server address baked into the app, set per machine in local.properties (gitignored):
//   theftlock.apiBaseUrl=http://192.168.1.20:4000/api/              (debug builds)
//   theftlock.releaseApiBaseUrl=https://theftlock.example.com/api/  (release builds, must be HTTPS)
// It can also be changed on the phone, on the enrollment screen.
val localProps = loadProps("local.properties")
val debugApiBaseUrl: String = localProps.getProperty("theftlock.apiBaseUrl") ?: "http://10.0.2.2:4000/api/"
val releaseApiBaseUrl: String = localProps.getProperty("theftlock.releaseApiBaseUrl") ?: ""

// Release signing key, from android/keystore.properties (gitignored). See README.
val keystoreProps = loadProps("keystore.properties")
val hasReleaseKey = keystoreProps.getProperty("storeFile") != null

android {
    namespace = "com.theftlock.app"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.theftlock.app"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
    }

    buildFeatures {
        buildConfig = true
        viewBinding = true
    }

    signingConfigs {
        if (hasReleaseKey) {
            create("release") {
                storeFile = rootProject.file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        debug {
            // Plain HTTP is allowed in debug builds only, for a server on your own network.
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            buildConfigField("String", "DEFAULT_API_BASE_URL", "\"$debugApiBaseUrl\"")
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            manifestPlaceholders["usesCleartextTraffic"] = "false"
            buildConfigField("String", "DEFAULT_API_BASE_URL", "\"$releaseApiBaseUrl\"")
            // Unsigned without a key; such an APK can't be installed, which is the point.
            if (hasReleaseKey) signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

// A release build that can't reach a server, or reaches it over plain HTTP, is useless or unsafe: stop early.
tasks.configureEach {
    if (name == "preReleaseBuild") {
        val url = releaseApiBaseUrl // a local copy: the configuration cache can't store references to this script
        doFirst {
            require(url.startsWith("https://")) {
                "Set theftlock.releaseApiBaseUrl=https://your-server/api/ in android/local.properties " +
                    "before building a release (HTTPS is required)."
            }
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.19.1")
    implementation("androidx.appcompat:appcompat:1.8.0")
    implementation("androidx.activity:activity-ktx:1.13.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.11.1")
    implementation("com.google.android.material:material:1.14.0")
    implementation("androidx.work:work-runtime-ktx:2.12.0")

    implementation("com.google.android.gms:play-services-location:21.4.0")
    // QR scanning through Google Play services: no camera permission needed in the app.
    implementation("com.google.android.gms:play-services-code-scanner:16.1.0")

    implementation(platform("com.google.firebase:firebase-bom:35.3.0"))
    implementation("com.google.firebase:firebase-messaging")

    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-play-services:1.11.0")
}
