# Marquee for Amazon Fire TV Stick

Standalone Android TV / Fire TV WebView launcher application for **Marquee Movies TV Streaming** (`https://marquee-movies-tv-streaming.ai.studio`).

## Features

- **Genuine Fire TV Launcher App**: Includes `LEANBACK_LAUNCHER` and a `320x180` Fire TV banner (`tv_banner.png`) so Marquee appears directly in **Your Apps & Channels** on Fire TV.
- **Fullscreen Cinema Mode**: Landscape orientation, hidden system bars, branded splash screen, and keep-screen-on during playback.
- **Fire TV Remote Support**:
  - **D-Pad (Up / Down / Left / Right)** & **OK / Select**: Navigates rows, cards, Playback Source (players), Server options (`Hindi (Dual Audio)`, `Server 1–12`, etc.), and Fullscreen controls.
  - **Back button**: Exits HTML5 fullscreen video first, then navigates backward inside the website history before asking to press Back again to exit.
  - **Menu button** (`≡` on Firestick remote): Opens a quick TV menu (**Home**, **Search**, **Reload Page**, **Check for Updates**, **Clear Cache & Reload**, **Exit App**).
  - **In-App Updates**: Automatically checks GitHub Releases on launch (without interrupting playback), verifies the permanent signing certificate & SHA-256 checksum, and launches the standard Fire OS installer when confirmed. See [RELEASING.md](./RELEASING.md) for permanent signing setup and automatic update publishing.
  - **Media keys**: Play/Pause, Fast Forward, and Rewind support for HTML5 video playback.
- **Popup Protection & Video Compatibility**: Hardware-accelerated WebView with third-party cookies enabled, fullscreen HTML5 `<video>` support, and ad-popup blocking (`window.open` / off-domain main-frame redirect prevention).

---

## Option 1: Download Compiled APK via GitHub Actions

1. Push this repository to GitHub.
2. Open your repository on GitHub and click the **Actions** tab.
3. Select **Build Fire TV Stick APK** (it runs automatically when `firestick-android/` changes, or click **Run workflow** manually).
4. Once the run finishes, scroll down to **Artifacts** and download **`Marquee-FireTV-APK`** (unzip it to get `Marquee-FireTV-release.apk`).

---

## Option 2: Build Locally in Android Studio

1. Open **Android Studio** and choose **Open** → select the `firestick-android` folder.
2. Wait for Gradle sync to complete (uses Android Gradle Plugin `8.5.2`, Gradle `8.7`, `minSdk 22`, `targetSdk 34` for Fire OS 5–8+ compatibility).
3. Select **Build → Build Bundle(s) / APK(s) → Build APK(s)** (or **Generate Signed Bundle / APK** for a release build).

---

## How to Install on Amazon Fire TV Stick (Downloader App)

1. **Enable Developer Options on Fire TV:**
   - Open **Settings → My Fire TV → About**.
   - Click your **Fire TV Stick** name **7 times** until it says *"You are already a developer."*
2. **Allow Unknown Apps for Downloader:**
   - Install the free **Downloader** app from the Amazon Appstore if you haven't already (open it once so it appears in settings).
   - Go to **Settings → My Fire TV → Developer Options → Install unknown apps**.
   - Turn **ON** for **Downloader**.
3. **Download and Install `Marquee-FireTV-release.apk`:**
   - Host or upload `Marquee-FireTV-release.apk` (for example, to a GitHub Release, Google Drive direct link, or local HTTP transfer tool).
   - Open **Downloader** on your Firestick, enter the direct `.apk` URL (or short code), and click **Go**.
   - When the download finishes, click **Install** → **Done**.
4. **Launch Marquee:**
   - Hold the **Home** button on your Firestick remote → choose **Apps** → select **Marquee** (you can press **Menu (`≡`)** on the icon and pick **Move to front** to pin it to your Fire TV home bar).
