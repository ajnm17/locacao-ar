plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}
android {
    namespace = "br.locacao.ar"
    compileSdk = 35
    defaultConfig {
        applicationId = "br.locacao.ar"
        minSdk = 26
        targetSdk = 35
        versionCode = 5
        versionName = "0.3.2"
    }
    signingConfigs {
        getByName("debug") {
            storeFile = file("../locacao-debug.keystore")
            storePassword = "android"; keyAlias = "locacao"; keyPassword = "android"
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}
dependencies {
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("com.google.ar:core:1.45.0")
}
