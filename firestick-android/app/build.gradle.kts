import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val versionPropertiesFile = rootProject.file("version.properties")
val versionProperties = Properties()
if (versionPropertiesFile.exists()) {
    versionPropertiesFile.inputStream().use { versionProperties.load(it) }
}

val baseMajor = versionProperties.getProperty("VERSION_MAJOR")?.toIntOrNull() ?: 1
val baseMinor = versionProperties.getProperty("VERSION_MINOR")?.toIntOrNull() ?: 0
val basePatch = versionProperties.getProperty("VERSION_PATCH")?.toIntOrNull() ?: 0
val baseCode = versionProperties.getProperty("VERSION_CODE")?.toIntOrNull() ?: 1
val baseGithubRepo = versionProperties.getProperty("GITHUB_REPO")?.trim().orEmpty()

val resolvedVersionCode = (project.findProperty("appVersionCode") as String?)?.toIntOrNull() ?: baseCode
val resolvedVersionName = (project.findProperty("appVersionName") as String?)?.trim()?.takeIf { it.isNotEmpty() }
    ?: "$baseMajor.$baseMinor.$basePatch"
val resolvedGithubRepo = (project.findProperty("githubRepo") as String?)?.trim()
    ?: System.getenv("GITHUB_REPOSITORY")?.trim()
    ?: baseGithubRepo

val keystorePropertiesFile = rootProject.file("keystore.properties")
val keystoreProperties = Properties()
if (keystorePropertiesFile.exists()) {
    keystorePropertiesFile.inputStream().use { keystoreProperties.load(it) }
}

val allowUnsignedRelease = (project.findProperty("allowUnsignedRelease") as String?)?.toBoolean() ?: false

android {
    namespace = "com.marquee.firetv"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.marquee.firetv"
        minSdk = 22
        targetSdk = 34
        versionCode = resolvedVersionCode
        versionName = resolvedVersionName

        buildConfigField("String", "START_URL", "\"https://marquee-movies-tv-streaming.ai.studio\"")
        buildConfigField("String", "GITHUB_REPO", "\"${resolvedGithubRepo.replace("\"", "")}\"")
    }

    signingConfigs {
        create("release") {
            val storePath = keystoreProperties.getProperty("storeFile")
                ?: System.getenv("ANDROID_KEYSTORE_PATH")
            if (!storePath.isNullOrBlank()) {
                val resolvedStore = rootProject.file(storePath)
                if (resolvedStore.exists()) {
                    storeFile = resolvedStore
                    storePassword = keystoreProperties.getProperty("storePassword")
                        ?: System.getenv("ANDROID_KEYSTORE_PASSWORD")
                        ?: ""
                    keyAlias = keystoreProperties.getProperty("keyAlias")
                        ?: System.getenv("ANDROID_KEY_ALIAS")
                        ?: ""
                    keyPassword = keystoreProperties.getProperty("keyPassword")
                        ?: System.getenv("ANDROID_KEY_PASSWORD")
                        ?: ""
                }
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            val releaseSigning = signingConfigs.getByName("release")
            if (releaseSigning.storeFile != null && releaseSigning.storeFile!!.exists()) {
                signingConfig = releaseSigning
            } else if (!allowUnsignedRelease) {
                throw GradleException(
                    "Permanent release signing keystore is required. Configure keystore.properties or GitHub Secrets."
                )
            }
        }
        debug {
            isMinifyEnabled = false
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.1")
    implementation("androidx.leanback:leanback:1.0.0")
    implementation("androidx.webkit:webkit:1.11.0")
    implementation("androidx.swiperefreshlayout:swiperefreshlayout:1.1.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
