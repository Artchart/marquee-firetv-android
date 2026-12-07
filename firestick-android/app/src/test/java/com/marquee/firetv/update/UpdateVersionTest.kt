package com.marquee.firetv.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdateVersionTest {

    @Test
    fun parseSemVer_handlesValidAndInvalidTags() {
        assertEquals(SemVer(1, 0, 0), UpdateVersion.parseSemVer("v1.0.0"))
        assertEquals(SemVer(2, 14, 3), UpdateVersion.parseSemVer("2.14.3"))
        assertEquals(SemVer(1, 2, 0), UpdateVersion.parseSemVer("V1.2.0-rc1"))
        assertNull(UpdateVersion.parseSemVer(""))
        assertNull(UpdateVersion.parseSemVer("invalid"))
        assertNull(UpdateVersion.parseSemVer("1.2.3.4"))
    }

    @Test
    fun isNewerVersion_enforcesStrictUpgradeAndNoDowngrade() {
        assertTrue(UpdateVersion.isNewerVersion(1, "1.0.0", 2, "1.0.1"))
        assertTrue(UpdateVersion.isNewerVersion(2, "1.0.1", 3, "1.1.0"))
        assertTrue(UpdateVersion.isNewerVersion(3, "1.1.0", null, "2.0.0"))

        // Equal versions are not updates
        assertFalse(UpdateVersion.isNewerVersion(2, "1.0.1", 2, "1.0.1"))
        assertFalse(UpdateVersion.isNewerVersion(2, "1.0.1", null, "1.0.1"))

        // Downgrades are always rejected
        assertFalse(UpdateVersion.isNewerVersion(5, "1.0.4", 4, "1.0.3"))
        assertFalse(UpdateVersion.isNewerVersion(5, "1.1.0", 6, "1.0.9"))
        assertFalse(UpdateVersion.isNewerVersion(5, "1.1.0", null, "1.0.9"))
    }

    @Test
    fun parseReleaseBodyMetadata_extractsVersionCodeAndSha256() {
        val sampleBody = """
            ## Marquee Movies TV - Fire TV Stick (v1.0.4)

            Version Name: 1.0.4
            Version Code: 5
            Package ID: com.marquee.firetv
            SHA-256: 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
            Signing Cert SHA-256: fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210
        """.trimIndent()

        assertEquals(5, UpdateVersion.parseVersionCodeFromBody(sampleBody))
        assertEquals(
            "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            UpdateVersion.parseSha256FromBody(sampleBody)
        )
    }

    @Test
    fun trustedGitHubDownloadUrl_acceptsOnlyOfficialHttpsHosts() {
        assertTrue(
            GitHubReleaseChecker.isTrustedGitHubDownloadUrl(
                "https://github.com/owner/repo/releases/download/v1.0.1/Marquee-FireTV-release.apk"
            )
        )
        assertTrue(
            GitHubReleaseChecker.isTrustedGitHubDownloadUrl(
                "https://objects.githubusercontent.com/github-production-release-asset-2e65be/example.apk"
            )
        )
        assertTrue(
            GitHubReleaseChecker.isTrustedGitHubDownloadUrl(
                "https://release-assets.githubusercontent.com/example.apk"
            )
        )
        assertTrue(
            GitHubReleaseChecker.isTrustedGitHubDownloadUrl(
                "https://github-releases.githubusercontent.com/example.apk"
            )
        )

        // Reject HTTP, unrelated domains, and lookalike suffixes
        assertFalse(
            GitHubReleaseChecker.isTrustedGitHubDownloadUrl(
                "http://github.com/owner/repo/releases/download/v1.0.1/Marquee-FireTV-release.apk"
            )
        )
        assertFalse(
            GitHubReleaseChecker.isTrustedGitHubDownloadUrl(
                "https://evil-github.com/Marquee-FireTV-release.apk"
            )
        )
        assertFalse(
            GitHubReleaseChecker.isTrustedGitHubDownloadUrl(
                "https://example.com/Marquee-FireTV-release.apk"
            )
        )
        assertFalse(GitHubReleaseChecker.isTrustedGitHubDownloadUrl("not-a-url"))
    }

    @Test
    fun githubReleaseChecker_interpretsValidReleaseRejectsMissingShaAndHandlesErrors() {
        val checker = GitHubReleaseChecker("owner/repo", 1, "1.0.0")
        val releaseJson = """
            {
              "tag_name": "v1.0.1",
              "draft": false,
              "prerelease": false,
              "body": "Version Name: 1.0.1\nVersion Code: 2\nSHA-256: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
              "assets": [
                {
                  "name": "Marquee-FireTV-release.apk.sha256",
                  "browser_download_url": "https://github.com/owner/repo/releases/download/v1.0.1/Marquee-FireTV-release.apk.sha256",
                  "size": 95
                },
                {
                  "name": "Marquee-FireTV-release.apk",
                  "browser_download_url": "https://github.com/owner/repo/releases/download/v1.0.1/Marquee-FireTV-release.apk",
                  "size": 4194304
                }
              ]
            }
        """.trimIndent()

        val result = checker.interpretReleaseJson(releaseJson)
        assertTrue(result is UpdateCheckResult.UpdateAvailable)
        val parsed = (result as UpdateCheckResult.UpdateAvailable).info
        assertEquals("1.0.1", parsed.versionName)
        assertEquals(2, parsed.versionCode)
        assertEquals(4194304L, parsed.apkSizeBytes)
        assertEquals(
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            parsed.expectedSha256
        )
        assertEquals(
            "https://github.com/owner/repo/releases/download/v1.0.1/Marquee-FireTV-release.apk",
            parsed.apkUrl
        )

        // Missing SHA-256 must never silently pass verification
        val missingShaJson = releaseJson.replace(
            "SHA-256: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            "Notes: missing checksum"
        )
        assertEquals(UpdateCheckResult.UpToDate, checker.interpretReleaseJson(missingShaJson))

        // Untrusted asset host must be rejected
        val untrustedHostJson = releaseJson.replace(
            "https://github.com/owner/repo/releases/download/v1.0.1/Marquee-FireTV-release.apk",
            "https://evil.example.com/Marquee-FireTV-release.apk"
        )
        assertEquals(UpdateCheckResult.UpToDate, checker.interpretReleaseJson(untrustedHostJson))

        // Draft releases return UpToDate and parseReleaseJson returns null
        val draftJson = releaseJson.replace("\"draft\": false", "\"draft\": true")
        assertEquals(UpdateCheckResult.UpToDate, checker.interpretReleaseJson(draftJson))
        assertNull(checker.parseReleaseJson(draftJson))

        // Malformed JSON returns Error so manual checks can inform the user
        assertTrue(checker.interpretReleaseJson("{not valid json") is UpdateCheckResult.Error)
        assertNotNull(checker.parseReleaseJson(releaseJson))
    }
}
