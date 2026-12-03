plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}
android {
    namespace = "br.locacao.ar"
    compileSdk = 35
    defaultConfig {
        minSdk = 26
        targetSdk = 35
        versionCode = 10
        versionName = "0.4.1"
    }
    flavorDimensions += "app"
    productFlavors {
        create("loc") { dimension = "app"; applicationId = "br.locacao.ar" }
        create("ifc") { dimension = "app"; applicationId = "br.locacao.ifc" }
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
    "locImplementation"("com.google.ar:core:1.45.0")
}
