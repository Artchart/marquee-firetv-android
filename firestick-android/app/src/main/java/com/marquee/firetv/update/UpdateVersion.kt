package com.marquee.firetv.update

object UpdateVersion {

    private val VERSION_CODE_REGEX = Regex("""(?im)^Version\s+Code:\s*(\d+)\s*$""")
    private val SHA256_REGEX = Regex("""(?im)^SHA-256:\s*([a-f0-9]{64})\s*$""")

    fun normalizeTagToVersionName(raw: String): String {
        return raw.trim().removePrefix("v").removePrefix("V")
    }

    fun parseSemVer(raw: String): SemVer? {
        val cleaned = normalizeTagToVersionName(raw)
            .substringBefore('-')
            .substringBefore('+')
            .trim()
        if (cleaned.isEmpty()) return null

        val parts = cleaned.split('.')
        if (parts.isEmpty() || parts.size > 3) return null

        val major = parts.getOrNull(0)?.toIntOrNull() ?: return null
        val minor = parts.getOrNull(1)?.toIntOrNull() ?: 0
        val patch = parts.getOrNull(2)?.toIntOrNull() ?: 0
        if (major < 0 || minor < 0 || patch < 0) return null

        return SemVer(major, minor, patch)
    }

    fun isNewerVersion(
        installedVersionCode: Int,
        installedVersionName: String,
        remoteVersionCode: Int?,
        remoteVersionName: String
    ): Boolean {
        val installedSem = parseSemVer(installedVersionName)
        val remoteSem = parseSemVer(remoteVersionName)

        // Never downgrade semantic version
        if (installedSem != null && remoteSem != null && remoteSem < installedSem) {
            return false
        }

        // When remote versionCode is published, never downgrade versionCode
        if (remoteVersionCode != null && remoteVersionCode > 0) {
            if (remoteVersionCode < installedVersionCode) {
                return false
            }
            if (remoteVersionCode > installedVersionCode) {
                return true
            }
        }

        if (installedSem != null && remoteSem != null) {
            return remoteSem > installedSem
        }

        return false
    }

    fun parseVersionCodeFromBody(body: String?): Int? {
        if (body.isNullOrBlank()) return null
        val match = VERSION_CODE_REGEX.find(body) ?: return null
        return match.groupValues.getOrNull(1)?.toIntOrNull()
    }

    fun parseSha256FromBody(body: String?): String? {
        if (body.isNullOrBlank()) return null
        val match = SHA256_REGEX.find(body) ?: return null
        return match.groupValues.getOrNull(1)?.lowercase()
    }
}
