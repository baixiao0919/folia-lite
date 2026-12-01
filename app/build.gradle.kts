import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// 签名信息只在本地 local.properties 里（已 gitignore），不把 keystore 路径和口令写进仓库。
val localSigning = Properties().apply {
    val file = rootProject.file("local.properties")
    if (file.exists()) file.reader(Charsets.UTF_8).use { load(it) }
}

android {
    namespace = "com.folialite"
    compileSdk = 36

    defaultConfig {
        applicationId = "folia.maimai.cn"
        minSdk = 26
        targetSdk = 36
        // 本地默认；CI 用 -PversionName=... -PversionCode=... 从 release tag 注入。
        versionCode = providers.gradleProperty("versionCode").orNull?.toIntOrNull() ?: 100
        versionName = providers.gradleProperty("versionName").orNull ?: "1.0.10"
        buildConfigField(
            "String",
            "UPDATE_REPO",
            "\"${providers.gradleProperty("updateRepo").orNull ?: "furry-maimai-fork/folia-lite"}\"",
        )
        // 仓库公开时用 GitHub Releases；仓库私有则填一个公开的 version.json 地址。
        buildConfigField(
            "String",
            "UPDATE_MANIFEST_URL",
            "\"${providers.gradleProperty("updateManifestUrl").orNull ?: ""}\"",
        )
    }

    signingConfigs {
        val storePath = localSigning.getProperty("folia.storeFile")
        if (!storePath.isNullOrBlank()) {
            create("release") {
                storeFile = file(storePath)
                storePassword = localSigning.getProperty("folia.storePassword")
                keyAlias = localSigning.getProperty("folia.keyAlias")
                keyPassword = localSigning.getProperty("folia.keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release")
        }
        debug {
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    packaging {
        resources.excludes += setOf("META-INF/*.kotlin_module")
    }

    buildFeatures {
        buildConfig = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.12.1")
}
