package com.marquee.firetv.update

data class SemVer(
    val major: Int,
    val minor: Int,
    val patch: Int
) : Comparable<SemVer> {
    override fun compareTo(other: SemVer): Int {
        if (major != other.major) return major.compareTo(other.major)
        if (minor != other.minor) return minor.compareTo(other.minor)
        return patch.compareTo(other.patch)
    }

    override fun toString(): String = "$major.$minor.$patch"
}

data class ReleaseUpdateInfo(
    val tagName: String,
    val versionName: String,
    val versionCode: Int?,
    val apkUrl: String,
    val apkSizeBytes: Long,
    val expectedSha256: String,
    val releaseNotes: String
)

sealed class UpdateCheckResult {
    data class UpdateAvailable(val info: ReleaseUpdateInfo) : UpdateCheckResult()
    data object UpToDate : UpdateCheckResult()
    data class Error(val reason: String) : UpdateCheckResult()
}

data class PendingInstallRecord(
    val apkPath: String,
    val versionName: String,
    val versionCode: Long
)
