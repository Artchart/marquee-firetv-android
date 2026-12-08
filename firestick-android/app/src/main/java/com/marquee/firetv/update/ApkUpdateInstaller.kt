package com.marquee.firetv.update

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import androidx.core.content.pm.PackageInfoCompat
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean

sealed class UpdatePreparationResult {
    data class ReadyToInstall(val apkFile: File, val archiveVersionCode: Long) : UpdatePreparationResult()
    data class Failed(val message: String) : UpdatePreparationResult()
    data object Cancelled : UpdatePreparationResult()
}

sealed class InstallLaunchResult {
    data object Launched : InstallLaunchResult()
    data object NeedsInstallPermission : InstallLaunchResult()
    data class Failed(val message: String) : InstallLaunchResult()
}

class ApkUpdateInstaller(private val context: Context) {

    fun cleanupOutdatedDownloads(installedVersionCode: Long) {
        try {
            val dir = File(context.cacheDir, UPDATES_DIR)
            if (!dir.exists()) return
            dir.listFiles()?.forEach { file ->
                if (file.name.endsWith(".part")) {
                    file.delete()
                } else if (file.name.endsWith(".apk")) {
                    val info = getPackageArchiveCompat(context.packageManager, file.absolutePath)
                    val archiveCode = info?.let { PackageInfoCompat.getLongVersionCode(it) } ?: 0L
                    if (info == null || archiveCode <= installedVersionCode) {
                        file.delete()
                    }
                }
            }
        } catch (_: Exception) {
        }
    }

    fun isApkReadyAndTrusted(apkFile: File): Boolean {
        if (!apkFile.exists() || apkFile.length() <= 0L) return false
        val pm = context.packageManager
        val archiveInfo = getPackageArchiveCompat(pm, apkFile.absolutePath) ?: return false
        if (archiveInfo.packageName != context.packageName) return false

        val installedInfo = getInstalledPackageCompat(pm, context.packageName) ?: return false
        val installedCode = PackageInfoCompat.getLongVersionCode(installedInfo)
        val archiveCode = PackageInfoCompat.getLongVersionCode(archiveInfo)
        if (archiveCode <= installedCode) return false

        val installedCerts = extractSignatureDigests(installedInfo)
        val archiveCerts = extractSignatureDigests(archiveInfo)
        return installedCerts.isNotEmpty() && archiveCerts.isNotEmpty() && installedCerts.any { it in archiveCerts }
    }

    fun downloadAndVerify(
        update: ReleaseUpdateInfo,
        cancelled: AtomicBoolean,
        onProgress: (percent: Int) -> Unit
    ): UpdatePreparationResult {
        val updatesDir = File(context.cacheDir, UPDATES_DIR)
        if (!updatesDir.exists() && !updatesDir.mkdirs()) {
            return UpdatePreparationResult.Failed("Could not prepare cache directory for update.")
        }

        val partFile = File(updatesDir, "Marquee-FireTV-update.apk.part")
        val finalFile = File(updatesDir, "Marquee-FireTV-update.apk")
        partFile.delete()
        finalFile.delete()

        return try {
            val downloaded = downloadWithRedirects(
                initialUrl = update.apkUrl,
                destFile = partFile,
                expectedSize = update.apkSizeBytes,
                cancelled = cancelled,
                onProgress = onProgress
            )
            if (!downloaded) {
                partFile.delete()
                return if (cancelled.get()) {
                    UpdatePreparationResult.Cancelled
                } else {
                    UpdatePreparationResult.Failed("Update download failed or was interrupted.")
                }
            }

            if (cancelled.get()) {
                partFile.delete()
                return UpdatePreparationResult.Cancelled
            }

            val (archiveVersionCode, verifyError) = verifyApk(partFile, update)
            if (verifyError != null) {
                partFile.delete()
                return UpdatePreparationResult.Failed(verifyError)
            }

            if (!partFile.renameTo(finalFile)) {
                partFile.copyTo(finalFile, overwrite = true)
                partFile.delete()
            }

            UpdatePreparationResult.ReadyToInstall(finalFile, archiveVersionCode)
        } catch (e: Exception) {
            partFile.delete()
            finalFile.delete()
            if (cancelled.get()) {
                UpdatePreparationResult.Cancelled
            } else {
                UpdatePreparationResult.Failed(e.message ?: "Update download failed.")
            }
        }
    }

    private fun downloadWithRedirects(
        initialUrl: String,
        destFile: File,
        expectedSize: Long,
        cancelled: AtomicBoolean,
        onProgress: (Int) -> Unit
    ): Boolean {
        var currentUrl = initialUrl
        var redirects = 0
        var connection: HttpURLConnection? = null

        while (redirects < MAX_REDIRECTS) {
            if (cancelled.get()) return false
            if (!GitHubReleaseChecker.isTrustedGitHubDownloadUrl(currentUrl)) {
                throw SecurityException("Refusing untrusted update download host.")
            }

            connection = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = TIMEOUT_MS
                readTimeout = TIMEOUT_MS
                setRequestProperty("User-Agent", "MarqueeFireTV-Updater")
            }

            val code = connection.responseCode
            if (code in 300..399) {
                val nextLoc = connection.getHeaderField("Location")
                connection.disconnect()
                if (nextLoc.isNullOrBlank()) return false
                currentUrl = URL(URL(currentUrl), nextLoc).toString()
                redirects++
                continue
            }

            if (code != HttpURLConnection.HTTP_OK) {
                connection.disconnect()
                return false
            }

            val contentLength = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                connection.contentLengthLong
            } else {
                connection.contentLength.toLong()
            }
            val totalBytes = contentLength.takeIf { it > 0L } ?: expectedSize
            connection.inputStream.use { input ->
                FileOutputStream(destFile).use { output ->
                    val buffer = ByteArray(16 * 1024)
                    var downloadedBytes = 0L
                    var lastReportedPercent = -1
                    while (true) {
                        if (cancelled.get()) return false
                        val bytesRead = input.read(buffer)
                        if (bytesRead == -1) break
                        output.write(buffer, 0, bytesRead)
                        downloadedBytes += bytesRead
                        if (totalBytes > 0L) {
                            val percent = ((downloadedBytes * 100L) / totalBytes).toInt().coerceIn(0, 100)
                            if (percent != lastReportedPercent) {
                                lastReportedPercent = percent
                                onProgress(percent)
                            }
                        }
                    }
                    output.flush()
                }
            }
            connection.disconnect()
            return destFile.exists() && destFile.length() > 0
        }

        connection?.disconnect()
        return false
    }

    private fun verifyApk(apkFile: File, update: ReleaseUpdateInfo): Pair<Long, String?> {
        if (!apkFile.exists() || apkFile.length() <= 0L) {
            return 0L to "Downloaded APK is empty."
        }

        if (update.apkSizeBytes > 0 && apkFile.length() != update.apkSizeBytes) {
            return 0L to "Downloaded APK size does not match release metadata."
        }

        val expectedSha = update.expectedSha256.trim().lowercase()
        if (expectedSha.length != 64) {
            return 0L to "Release checksum metadata is missing or invalid."
        }
        val actualSha = computeFileSha256(apkFile)
        if (!actualSha.equals(expectedSha, ignoreCase = true)) {
            return 0L to "APK checksum verification failed."
        }

        val pm = context.packageManager
        val archiveInfo = getPackageArchiveCompat(pm, apkFile.absolutePath)
            ?: return 0L to "Downloaded file is not a valid Android package."

        if (archiveInfo.packageName != context.packageName) {
            return 0L to "Package ID mismatch (${archiveInfo.packageName})."
        }

        val installedInfo = getInstalledPackageCompat(pm, context.packageName)
            ?: return 0L to "Could not verify installed application metadata."

        val installedCode = PackageInfoCompat.getLongVersionCode(installedInfo)
        val archiveCode = PackageInfoCompat.getLongVersionCode(archiveInfo)
        if (archiveCode <= installedCode) {
            return archiveCode to "Downloaded APK is not newer than the installed version."
        }

        val installedCerts = extractSignatureDigests(installedInfo)
        val archiveCerts = extractSignatureDigests(archiveInfo)
        if (installedCerts.isEmpty() || archiveCerts.isEmpty()) {
            return archiveCode to "Missing signing certificate on APK."
        }
        val signatureMatches = installedCerts.any { it in archiveCerts }
        if (!signatureMatches) {
            return archiveCode to "Update signing certificate does not match this app. Installation aborted."
        }

        return archiveCode to null
    }

    fun launchSystemInstaller(apkFile: File): InstallLaunchResult {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !context.packageManager.canRequestPackageInstalls()
        ) {
            return InstallLaunchResult.NeedsInstallPermission
        }

        return try {
            val uri: Uri = FileProvider.getUriForFile(
                context,
                "${context.packageName}.fileprovider",
                apkFile
            )

            @Suppress("DEPRECATION")
            val installIntent = if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                Intent(Intent.ACTION_INSTALL_PACKAGE).apply {
                    data = uri
                    putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true)
                    putExtra(Intent.EXTRA_RETURN_RESULT, true)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP)
                }
            } else {
                null
            }

            val viewIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP)
            }

            val pm = context.packageManager
            val chosenIntent = when {
                installIntent != null && installIntent.resolveActivity(pm) != null -> installIntent
                viewIntent.resolveActivity(pm) != null -> viewIntent
                else -> null
            } ?: return InstallLaunchResult.Failed("No compatible Android package installer was found on this device.")

            context.startActivity(chosenIntent)
            InstallLaunchResult.Launched
        } catch (e: Exception) {
            InstallLaunchResult.Failed(e.message ?: "Unable to open Android package installer.")
        }
    }

    fun tryLaunchInstallPermissionSettings(): Boolean {
        val pm = context.packageManager
        val candidates = buildList {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                add(
                    Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:${context.packageName}")
                    ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            }
            add(Intent(Settings.ACTION_SECURITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            add(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }

        for (intent in candidates) {
            if (intent.resolveActivity(pm) != null) {
                try {
                    context.startActivity(intent)
                    return true
                } catch (_: ActivityNotFoundException) {
                } catch (_: SecurityException) {
                }
            }
        }
        return false
    }

    @Suppress("DEPRECATION")
    private fun getPackageArchiveCompat(pm: PackageManager, path: String): PackageInfo? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pm.getPackageArchiveInfo(
                path,
                PackageManager.PackageInfoFlags.of(
                    (PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES).toLong()
                )
            )
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            pm.getPackageArchiveInfo(
                path,
                PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES
            )
        } else {
            pm.getPackageArchiveInfo(path, PackageManager.GET_SIGNATURES)
        }
    }

    @Suppress("DEPRECATION")
    private fun getInstalledPackageCompat(pm: PackageManager, pkg: String): PackageInfo? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pm.getPackageInfo(
                pkg,
                PackageManager.PackageInfoFlags.of(
                    (PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES).toLong()
                )
            )
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            pm.getPackageInfo(
                pkg,
                PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES
            )
        } else {
            pm.getPackageInfo(pkg, PackageManager.GET_SIGNATURES)
        }
    }

    /**
     * Collects SHA-256 certificate digests across both SigningInfo (API 28+, checking
     * apkContentsSigners and signingCertificateHistory because getPackageArchiveInfo can
     * leave one null on some Android 14 / Fire OS builds) and legacy signatures[].
     */
    @Suppress("DEPRECATION")
    internal fun extractSignatureDigests(info: PackageInfo): Set<String> {
        val collected = LinkedHashSet<Signature>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val signingInfo = info.signingInfo
            if (signingInfo != null) {
                signingInfo.apkContentsSigners?.forEach { collected.add(it) }
                signingInfo.signingCertificateHistory?.forEach { collected.add(it) }
            }
        }
        info.signatures?.forEach { collected.add(it) }

        if (collected.isEmpty()) return emptySet()
        return collected.map { sig -> sha256Hex(sig.toByteArray()) }.toSet()
    }

    private fun computeFileSha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { input ->
            val buf = ByteArray(16 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n <= 0) break
                digest.update(buf, 0, n)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private fun sha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        return digest.joinToString("") { "%02x".format(it) }
    }

    companion object {
        private const val UPDATES_DIR = "updates"
        private const val TIMEOUT_MS = 15000
        private const val MAX_REDIRECTS = 6
    }
}
