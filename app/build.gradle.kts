import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// 绛惧悕淇℃伅鍙湪鏈湴 local.properties 閲岋紙宸?gitignore锛夛紝涓嶆妸 keystore 璺緞鍜屽彛浠ゅ啓杩涗粨搴撱€?
val localSigning = Properties().apply {
    val file = rootProject.file("local.properties")
    if (file.exists()) file.reader(Charsets.UTF_8).use { load(it) }
}

android {
    namespace = "com.folialite"
    compileSdk = 36

    defaultConfig {
        // 和原版 Lite（folia.maimai.cn）分开装：这一支带飞牛音乐 + 四源 MV
        applicationId = "com.folialite.fn"
        minSdk = 26
        targetSdk = 36
        // 鏈湴榛樿锛汣I 鐢?-PversionName=... -PversionCode=... 浠?release tag 娉ㄥ叆銆?
        versionCode = providers.gradleProperty("versionCode").orNull?.toIntOrNull() ?: 134
        versionName = providers.gradleProperty("versionName").orNull ?: "1.3.4-fn"
        buildConfigField(
            "String",
            "UPDATE_REPO",
            "\"${providers.gradleProperty("updateRepo").orNull ?: "furry-maimai-fork/folia-lite"}\"",
        )
        // 浠撳簱鍏紑鏃剁敤 GitHub Releases锛涗粨搴撶鏈夊垯濉竴涓叕寮€鐨?version.json 鍦板潃銆?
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

    // 飞牛音乐的播放内核 + 媒体会话（发布成系统 MediaSession，Lite 现有界面直接就能读到）
    implementation("androidx.media3:media3-exoplayer:1.5.1")
    implementation("androidx.media3:media3-session:1.5.1")
    // MV 全屏播放用的 PlayerView（控制条 / 自适应比例）
    implementation("androidx.media3:media3-ui:1.5.1")
}




