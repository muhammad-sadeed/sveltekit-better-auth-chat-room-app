plugins {
    id("com.android.application")
}

// Origin of the hosted site (gradle.properties, overridable with -PappOrigin=...).
val appOrigin: String = providers.gradleProperty("appOrigin").get().trimEnd('/')
require(Regex("^https://[A-Za-z0-9.-]+(:\\d+)?$").matches(appOrigin)) {
    "appOrigin must be a bare https origin, got '$appOrigin'"
}

// versionName/versionCode follow the repo's package.json, like the desktop app.
val appVersion: String = Regex("\"version\"\\s*:\\s*\"(\\d+\\.\\d+\\.\\d+)\"")
    .find(rootDir.resolve("../package.json").readText())
    ?.groupValues?.get(1)
    ?: error("Could not read version from package.json")
val appVersionCode: Int = appVersion.split('.').map(String::toInt)
    .let { (major, minor, patch) -> major * 10000 + minor * 100 + patch }
    .coerceAtLeast(1)

// Release signing comes from env vars (CI decodes the keystore to a temp file).
// Without them, release builds fall back to the debug key.
val keystoreFile: String? = System.getenv("ANDROID_KEYSTORE_FILE")?.takeIf { it.isNotBlank() }

android {
    namespace = "com.muhammadsadeed.p2pchat"
    // 36 because androidbrowserhelper 2.8 (androidx.browser 1.10) requires it; runtime target stays 35.
    compileSdk = 36

    defaultConfig {
        applicationId = "com.muhammadsadeed.p2pchat"
        minSdk = 26
        targetSdk = 35
        versionCode = appVersionCode
        versionName = appVersion

        buildConfigField("String", "APP_ORIGIN", "\"$appOrigin\"")
        manifestPlaceholders["appHost"] = appOrigin.removePrefix("https://").substringBefore(':')
        resValue("string", "launch_url", "$appOrigin/?source=twa")
        // Digital Asset Links statement (pairs with /.well-known/assetlinks.json on the site).
        resValue(
            "string",
            "asset_statements",
            """[{\"relation\": [\"delegate_permission/common.handle_all_urls\"], \"target\": {\"namespace\": \"web\", \"site\": \"$appOrigin\"}}]""",
        )
    }

    signingConfigs {
        if (keystoreFile != null) {
            create("release") {
                storeFile = file(keystoreFile)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }

    buildFeatures {
        buildConfig = true
        resValues = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.8.0")
    implementation("androidx.core:core-ktx:1.17.0")
}
