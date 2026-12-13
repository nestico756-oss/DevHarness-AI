import java.net.URI

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
}

val configuredBackendUrl = providers.gradleProperty("devharnessBackendUrl")
    .orElse(providers.environmentVariable("DEVHARNESS_BACKEND_URL"))
    .orNull
    ?.trim()
    .orEmpty()
val parsedBackendUrl = configuredBackendUrl
    .takeIf(String::isNotEmpty)
    ?.let { runCatching { URI(it) }.getOrNull() }
require(
    configuredBackendUrl.isEmpty()
        || (
            parsedBackendUrl != null
                && parsedBackendUrl.scheme == "https"
                && parsedBackendUrl.host != null
                && parsedBackendUrl.rawUserInfo == null
                && parsedBackendUrl.rawQuery == null
                && parsedBackendUrl.rawFragment == null
                && parsedBackendUrl.rawPath.orEmpty() in setOf("", "/")
                && (parsedBackendUrl.port == -1 || parsedBackendUrl.port in 1..65535)
        ),
) { "Set devharnessBackendUrl to a valid HTTPS backend origin, or leave it unset until deployment" }
val escapedBackendUrl = configuredBackendUrl
    .replace("\\", "\\\\")
    .replace("\"", "\\\"")

android {
    namespace = "ai.devharness.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "ai.devharness.app"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("String", "BACKEND_URL", "\"$escapedBackendUrl\"")
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

dependencies {
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material.icons.core)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)

    debugImplementation(libs.androidx.compose.ui.tooling)

    testImplementation(libs.junit)
    testImplementation(libs.json)
}
