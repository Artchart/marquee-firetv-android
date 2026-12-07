package com.marquee.firetv.update

import android.content.Context

class UpdatePreferences(context: Context) {
    private val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun isVersionDismissed(versionName: String): Boolean {
        val dismissed = prefs.getString(KEY_DISMISSED_VERSION, null) ?: return false
        return dismissed.equals(versionName.trim(), ignoreCase = true)
    }

    fun markVersionDismissed(versionName: String) {
        prefs.edit().putString(KEY_DISMISSED_VERSION, versionName.trim()).apply()
    }

    fun clearDismissedVersion() {
        prefs.edit().remove(KEY_DISMISSED_VERSION).apply()
    }

    fun savePendingInstall(apkPath: String, versionName: String, versionCode: Long) {
        prefs.edit()
            .putString(KEY_PENDING_APK_PATH, apkPath)
            .putString(KEY_PENDING_VERSION_NAME, versionName)
            .putLong(KEY_PENDING_VERSION_CODE, versionCode)
            .apply()
    }

    fun getPendingInstall(): PendingInstallRecord? {
        val path = prefs.getString(KEY_PENDING_APK_PATH, null) ?: return null
        val versionName = prefs.getString(KEY_PENDING_VERSION_NAME, "") ?: ""
        val versionCode = prefs.getLong(KEY_PENDING_VERSION_CODE, 0L)
        if (path.isBlank()) return null
        return PendingInstallRecord(path, versionName, versionCode)
    }

    fun clearPendingInstall() {
        prefs.edit()
            .remove(KEY_PENDING_APK_PATH)
            .remove(KEY_PENDING_VERSION_NAME)
            .remove(KEY_PENDING_VERSION_CODE)
            .apply()
    }

    companion object {
        private const val PREFS_NAME = "marquee_update_prefs"
        private const val KEY_DISMISSED_VERSION = "dismissed_version_name"
        private const val KEY_PENDING_APK_PATH = "pending_apk_path"
        private const val KEY_PENDING_VERSION_NAME = "pending_version_name"
        private const val KEY_PENDING_VERSION_CODE = "pending_version_code"
    }
}
