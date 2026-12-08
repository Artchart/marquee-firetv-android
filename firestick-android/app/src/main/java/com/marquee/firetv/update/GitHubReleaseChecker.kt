package com.marquee.firetv.update

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL

class GitHubReleaseChecker(
    private val githubRepo: String,
    private val installedVersionCode: Int,
    private val installedVersionName: String
) {
    fun checkForUpdate(): UpdateCheckResult {
        val repo = githubRepo.trim()
        if (!REPO_SLUG_REGEX.matches(repo)) {
            return UpdateCheckResult.Error("GitHub repository is not configured.")
        }

        val apiUrl = "https://api.github.com/repos/$repo/releases/latest"
        var connection: HttpURLConnection? = null
        return try {
            connection = (URL(apiUrl).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = TIMEOUT_MS
                readTimeout = TIMEOUT_MS
                instanceFollowRedirects = true
                setRequestProperty("Accept", "application/vnd.github+json")
                setRequestProperty("X-GitHub-Api-Version", "2022-11-28")
                setRequestProperty("User-Agent", "MarqueeFireTV/$installedVersionName")
            }

            val status = connection.responseCode
            if (status == HttpURLConnection.HTTP_NOT_FOUND) {
                return UpdateCheckResult.UpToDate
            }
            if (status != HttpURLConnection.HTTP_OK) {
                return UpdateCheckResult.Error("GitHub Releases returned HTTP $status.")
            }

            val rawJson = BufferedReader(InputStreamReader(connection.inputStream)).use { reader ->
                reader.readText()
            }
            interpretReleaseJson(rawJson)
        } catch (e: Exception) {
            UpdateCheckResult.Error(e.message ?: "Unable to reach GitHub Releases.")
        } finally {
            connection?.disconnect()
        }
    }

    internal fun interpretReleaseJson(rawJson: String): UpdateCheckResult {
        return try {
            val json = JSONObject(rawJson)
            if (json.optBoolean("draft", false) || json.optBoolean("prerelease", false)) {
                return UpdateCheckResult.UpToDate
            }

            val parsed = parseReleaseObject(json) ?: return UpdateCheckResult.UpToDate
            UpdateCheckResult.UpdateAvailable(parsed)
        } catch (e: JSONException) {
            UpdateCheckResult.Error(e.message ?: "Invalid release metadata.")
        }
    }

    internal fun parseReleaseJson(rawJson: String): ReleaseUpdateInfo? {
        return try {
            val json = JSONObject(rawJson)
            if (json.optBoolean("draft", false) || json.optBoolean("prerelease", false)) {
                return null
            }
            parseReleaseObject(json)
        } catch (_: JSONException) {
            null
        }
    }

    private fun parseReleaseObject(json: JSONObject): ReleaseUpdateInfo? {
        val tagName = json.optString("tag_name", "").trim()
        if (tagName.isEmpty()) return null

        val remoteVersionName = UpdateVersion.normalizeTagToVersionName(tagName)
        val body = json.optString("body", "")
        val remoteVersionCode = UpdateVersion.parseVersionCodeFromBody(body)

        if (!UpdateVersion.isNewerVersion(
                installedVersionCode = installedVersionCode,
                installedVersionName = installedVersionName,
                remoteVersionCode = remoteVersionCode,
                remoteVersionName = remoteVersionName
            )
        ) {
            return null
        }

        val assets = json.optJSONArray("assets") ?: return null
        val apkAsset = findApkAsset(assets) ?: return null
        val downloadUrl = apkAsset.optString("browser_download_url", "").trim()
        if (!isTrustedGitHubDownloadUrl(downloadUrl)) return null

        // Require explicit 64-hex SHA-256 digest so integrity is always verified before install
        val shaFromBody = UpdateVersion.parseSha256FromBody(body) ?: return null
        val apkSize = apkAsset.optLong("size", -1L)

        return ReleaseUpdateInfo(
            tagName = tagName,
            versionName = remoteVersionName,
            versionCode = remoteVersionCode,
            apkUrl = downloadUrl,
            apkSizeBytes = apkSize,
            expectedSha256 = shaFromBody,
            releaseNotes = body.trim()
        )
    }

    private fun findApkAsset(assets: JSONArray): JSONObject? {
        var fallbackApk: JSONObject? = null
        for (i in 0 until assets.length()) {
            val asset = assets.optJSONObject(i) ?: continue
            val name = asset.optString("name", "").trim()
            if (name.equals(PREFERRED_APK_NAME, ignoreCase = true)) {
                return asset
            }
            if (fallbackApk == null && name.endsWith(".apk", ignoreCase = true)) {
                fallbackApk = asset
            }
        }
        return fallbackApk
    }

    companion object {
        private const val TIMEOUT_MS = 8000
        private const val PREFERRED_APK_NAME = "Marquee-FireTV-release.apk"
        private val REPO_SLUG_REGEX = Regex("""^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$""")
        private val TRUSTED_DOWNLOAD_HOSTS = setOf(
            "github.com",
            "objects.githubusercontent.com",
            "release-assets.githubusercontent.com",
            "github-releases.githubusercontent.com"
        )

        fun isTrustedGitHubDownloadUrl(rawUrl: String): Boolean {
            return try {
                val uri = URI(rawUrl.trim())
                if (!uri.scheme.equals("https", ignoreCase = true)) return false
                val host = uri.host?.lowercase() ?: return false
                TRUSTED_DOWNLOAD_HOSTS.any { trusted ->
                    host == trusted || host.endsWith(".$trusted")
                }
            } catch (_: Exception) {
                false
            }
        }
    }
}
