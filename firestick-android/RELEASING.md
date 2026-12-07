# Fire TV Stick Release & Automatic Update Guide

## How Website vs. Fire TV App Updates Work

- **Website / Streaming / Server Updates:** Changes to the hosted web app (`src/`, `server.ts`, streaming providers, TMDB features) go live automatically as soon as the website is redeployed. **No APK rebuild is needed**, and GitHub Actions will **not** trigger an APK build for website-only commits.
- **Fire TV Wrapper Updates:** Changes inside `firestick-android/` or `.github/workflows/build-firestick-apk.yml` pushed to the `main` branch automatically:
  1. Increment `versionCode` and `versionName` monotonically (`v1.0.0` -> `v1.0.1`, `versionCode` `1` -> `2`).
  2. Run Android unit tests (`gradle test`).
  3. Build and sign `Marquee-FireTV-release.apk` with your **permanent keystore**.
  4. Verify the APK signature (`apksigner verify`) and compute its SHA-256 digest.
  5. Publish a versioned **GitHub Release** (`--latest`) attaching `Marquee-FireTV-release.apk` and `Marquee-FireTV-release.apk.sha256`.

---

## One-Time Permanent Signing Keystore Setup

Android and Fire OS require **every future update** to keep the exact same `applicationId` (`com.marquee.firetv`) and **exact same signing certificate**. Never generate a second signing key for future releases.

### 1. Generate the Permanent Keystore Once (Local Machine)

```bash
keytool -genkeypair -v \
  -keystore marquee-firetv-release.keystore \
  -alias marquee \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000
```

Choose strong passwords for both the keystore and key alias, and remember them.

### 2. Back Up the Signing Key Securely

If you lose this keystore file or its passwords, you will **not** be able to publish in-place updates for already-installed Fire TV Sticks (users would have to uninstall and lose local data).

1. Store `marquee-firetv-release.keystore` in an **encrypted password manager attachment** and an **offline encrypted backup drive** (never commit it to Git).
2. Store the keystore password, key alias (`marquee`), and key password in your password manager alongside the file.

### 3. Add GitHub Repository Secrets

Encode the keystore file to base64 without line breaks:

- **macOS:** `base64 -i marquee-firetv-release.keystore | pbcopy`
- **Linux:** `base64 -w 0 marquee-firetv-release.keystore`
- **Windows (PowerShell):** `[Convert]::ToBase64String([IO.File]::ReadAllBytes("marquee-firetv-release.keystore")) | Set-Clipboard`

In your GitHub repository, open **Settings → Secrets and variables → Actions → New repository secret** and add all four required secrets (plus the optional signing fingerprint lock):

| Secret Name | Required | Value |
| --- | --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Yes | Base64 string of `marquee-firetv-release.keystore` |
| `ANDROID_KEYSTORE_PASSWORD` | Yes | Your keystore password |
| `ANDROID_KEY_ALIAS` | Yes | `marquee` (or the alias you chose) |
| `ANDROID_KEY_PASSWORD` | Yes | Your key password |
| `ANDROID_SIGNING_CERT_SHA256` | Recommended | 64-hex SHA-256 fingerprint of Signer #1 from `keytool -list -v` (CI also automatically locks against `Signing Cert SHA-256:` from the previous published release) |

The workflow will refuse to build or publish a release if any of the four required keystore secrets is missing or if the signing certificate SHA-256 does not match the previous release or `ANDROID_SIGNING_CERT_SHA256`.

---

## Releasing Future Fire TV Updates

### Automatic Release (Recommended)
1. Make your changes inside `firestick-android/` and push/merge to `main` (concurrent pushes on `main` are queued safely by GitHub Actions concurrency locking so `versionCode` never collides).
2. GitHub Actions runs **Build Fire TV Stick APK**, increments `versionCode` and `versionName` monotonically, signs with your permanent key, verifies the signing certificate SHA-256, and publishes the new **GitHub Release**.

### Manual Release (Minor / Major Version Bump)
1. Open **Actions → Build Fire TV Stick APK → Run workflow**.
2. Choose `patch`, `minor`, or `major` and click **Run workflow**.

---

## How Firestick Users Receive Updates

1. Once the initial page finishes loading, Marquee checks `https://api.github.com/repos/<owner>/<repo>/releases/latest` in the background (with zero impact on startup or playback if offline/GitHub is unreachable).
2. If a newer version is published and the user has not dismissed it, an **Update Available** dialog displays the current and new versions with **Update Now** and **Later** buttons (never interrupting active `/watch/` or fullscreen video playback).
3. Selecting **Later** remembers that version so the user is not prompted repeatedly for the same release; pressing **Back** closes the prompt for the current session without permanently hiding it. Users can also check manually anytime via **Remote Menu (`≡`) → Check for Updates**.
4. Selecting **Update Now** downloads `Marquee-FireTV-release.apk` strictly over HTTPS from trusted GitHub release hosts, verifies its size, required SHA-256 hash, package ID (`com.marquee.firetv`), strictly newer `versionCode`, and matching signing certificate across `SigningInfo` and legacy `signatures[]`, then opens the Fire OS package installer (persisting pending install state if the user grants *Install unknown apps* in Fire TV Settings) while keeping all saved watchlist & watch history data.
