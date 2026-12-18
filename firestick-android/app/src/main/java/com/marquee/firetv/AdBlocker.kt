package com.marquee.firetv

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Blocks ad, pop-under and adult ad networks for every request the WebView makes, including the
 * requests inside the providers' player frames (the website's own shield cannot reach those).
 *
 * Three lists, matched on the host and every parent domain (ads.example.com matches example.com):
 *  1. BUILT_IN_BLOCK: always on, ships with the app.
 *  2. A public ad list (HaGeZi Light, ~90k domains), downloaded and refreshed weekly.
 *  3. The owner's own list: adblock.txt at the root of the GitHub repo, refreshed every few hours.
 *     One site per line; "allow site" lines unblock a site; # starts a comment.
 * Sites blocked or unblocked from the app menu on this device are added on top.
 *
 * Marquee itself, the player sites and the common script / font / video CDNs are never blocked,
 * and video stream files are never blocked by the downloaded list (only by the curated ones).
 */
class AdBlocker(context: Context, private val repoSlug: String) {

    data class ServerReport(
        val server: String,
        val blocked: Int,
        val seen: List<Pair<String, Int>>
    )

    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences("marquee_adblock", Context.MODE_PRIVATE)
    private val publicListFile = File(appContext.filesDir, "adblock_public.txt")
    private val ownerListFile = File(appContext.filesDir, "adblock_owner.txt")
    private val worker = Executors.newSingleThreadExecutor()
    private val refreshing = AtomicBoolean(false)

    @Volatile private var publicBlock: Set<String> = emptySet()
    @Volatile private var ownerBlock: Set<String> = emptySet()
    @Volatile private var ownerAllow: Set<String> = emptySet()
    @Volatile private var deviceBlock: Set<String> = prefs.getStringSet(KEY_DEVICE_BLOCK, null)?.toSet() ?: emptySet()
    @Volatile var enabled: Boolean = prefs.getBoolean(KEY_ENABLED, true)
        private set

    // ---------- report: what each server loaded ----------
    @Volatile private var currentServer: String = ""
    private val blockedCounts = ConcurrentHashMap<String, AtomicInteger>()
    private val seenHosts = ConcurrentHashMap<String, ConcurrentHashMap<String, AtomicInteger>>()

    val publicListSize: Int get() = publicBlock.size
    val ownerListSize: Int get() = ownerBlock.size

    fun start() {
        worker.execute {
            publicBlock = parseList(readFile(publicListFile)).first
            val (block, allow) = parseList(readFile(ownerListFile))
            ownerBlock = block
            ownerAllow = allow
        }
        refreshLists(force = false, onDone = null)
    }

    fun setEnabled(on: Boolean) {
        enabled = on
        prefs.edit().putBoolean(KEY_ENABLED, on).apply()
    }

    /** Download the public and owner lists if they are due (or always, when forced). */
    fun refreshLists(force: Boolean, onDone: ((Boolean) -> Unit)?) {
        if (!refreshing.compareAndSet(false, true)) {
            onDone?.invoke(false)
            return
        }
        worker.execute {
            var ok = true
            try {
                val now = System.currentTimeMillis()
                if (force || now - prefs.getLong(KEY_PUBLIC_AT, 0L) > PUBLIC_REFRESH_MS || publicBlock.isEmpty()) {
                    val text = download(PUBLIC_LIST_URL)
                    val parsed = text?.let { parseList(it).first }
                    if (parsed != null && parsed.size > 1000) {
                        publicListFile.writeText(text)
                        publicBlock = parsed
                        prefs.edit().putLong(KEY_PUBLIC_AT, now).apply()
                    } else {
                        ok = false
                    }
                }
                if (repoSlug.isNotBlank() &&
                    (force || now - prefs.getLong(KEY_OWNER_AT, 0L) > OWNER_REFRESH_MS)
                ) {
                    val text = download("https://raw.githubusercontent.com/$repoSlug/main/adblock.txt")
                    if (text != null) {
                        val (block, allow) = parseList(text)
                        ownerListFile.writeText(text)
                        ownerBlock = block
                        ownerAllow = allow
                        prefs.edit().putLong(KEY_OWNER_AT, now).apply()
                    } else {
                        ok = false
                    }
                }
            } catch (e: Exception) {
                ok = false
            } finally {
                refreshing.set(false)
            }
            onDone?.invoke(ok)
        }
    }

    /** Called from WebViewClient.shouldInterceptRequest (a background thread). */
    fun intercept(request: WebResourceRequest?): WebResourceResponse? {
        if (request == null || request.isForMainFrame) return null
        val uri = request.url ?: return null
        val scheme = uri.scheme?.lowercase(Locale.US) ?: return null
        if (scheme != "http" && scheme != "https") return null
        val host = uri.host?.lowercase(Locale.US)?.trimEnd('.') ?: return null

        if (matches(host, PLAYER_HOSTS)) {
            currentServer = serverName(host)
            return null
        }
        if (!enabled || isNeverBlocked(host)) return null

        if (isBlocked(host, isStreamFile(uri))) {
            val server = currentServer.ifEmpty { OTHER }
            blockedCounts.getOrPut(server) { AtomicInteger() }.incrementAndGet()
            return emptyResponse(uri)
        }

        if (currentServer.isNotEmpty() && !isMarqueeHost(host)) {
            val seen = seenHosts.getOrPut(currentServer) { ConcurrentHashMap() }
            if (seen.size < MAX_SEEN_PER_SERVER || seen.containsKey(host)) {
                seen.getOrPut(host) { AtomicInteger() }.incrementAndGet()
            }
        }
        return null
    }

    /** For the frame script: should a box loading this host be hidden? */
    fun isAdHost(rawHost: String?): Boolean {
        val host = rawHost?.lowercase(Locale.US)?.trimEnd('.') ?: return false
        if (!enabled || host.isEmpty() || matches(host, PLAYER_HOSTS) || isNeverBlocked(host)) return false
        return isBlocked(host, false)
    }

    fun isBlocked(host: String, streamFile: Boolean): Boolean {
        if (matches(host, ownerAllow)) return false
        if (matches(host, deviceBlock) || matches(host, ownerBlock) || matches(host, BUILT_IN_BLOCK)) return true
        return !streamFile && matches(host, publicBlock)
    }

    fun reports(): List<ServerReport> {
        val servers = (blockedCounts.keys + seenHosts.keys).toSortedSet()
        return servers.map { server ->
            val seen = seenHosts[server].orEmpty()
                .map { it.key to it.value.get() }
                .filter { !isBlocked(it.first, false) }
                .sortedByDescending { it.second }
            ServerReport(server, blockedCounts[server]?.get() ?: 0, seen)
        }
    }

    fun clearReports() {
        blockedCounts.clear()
        seenHosts.clear()
    }

    fun deviceBlockedSites(): List<String> = deviceBlock.sorted()

    fun blockOnThisDevice(hosts: Collection<String>) {
        val next = deviceBlock + hosts.map { it.lowercase(Locale.US) }.filter { !isNeverBlocked(it) }
        deviceBlock = next
        prefs.edit().putStringSet(KEY_DEVICE_BLOCK, next).apply()
    }

    fun unblockOnThisDevice(hosts: Collection<String>) {
        val next = deviceBlock - hosts.toSet()
        deviceBlock = next
        prefs.edit().putStringSet(KEY_DEVICE_BLOCK, next).apply()
    }

    fun shutdown() {
        worker.shutdownNow()
    }

    // ---------- helpers ----------

    private fun isNeverBlocked(host: String): Boolean =
        isMarqueeHost(host) || matches(host, NEVER_BLOCK)

    private fun isMarqueeHost(host: String): Boolean = matches(host, MARQUEE_HOSTS)

    private fun serverName(host: String): String {
        var h = host
        while (true) {
            PLAYER_NAMES[h]?.let { return it }
            val dot = h.indexOf('.')
            if (dot < 0) return host
            h = h.substring(dot + 1)
        }
    }

    private fun readFile(file: File): String = try {
        if (file.exists()) file.readText() else ""
    } catch (e: Exception) {
        ""
    }

    private fun download(url: String): String? {
        var connection: HttpURLConnection? = null
        return try {
            connection = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 15000
                readTimeout = 30000
                instanceFollowRedirects = true
                setRequestProperty("User-Agent", "MarqueeFireTV/${BuildConfig.VERSION_NAME}")
            }
            if (connection.responseCode != HttpURLConnection.HTTP_OK) null
            else connection.inputStream.bufferedReader().use { it.readText() }
        } catch (e: Exception) {
            null
        } finally {
            connection?.disconnect()
        }
    }

    companion object {
        private const val KEY_ENABLED = "enabled"
        private const val KEY_PUBLIC_AT = "public_at"
        private const val KEY_OWNER_AT = "owner_at"
        private const val KEY_DEVICE_BLOCK = "device_block"
        private const val PUBLIC_REFRESH_MS = 7L * 24 * 60 * 60 * 1000
        private const val OWNER_REFRESH_MS = 3L * 60 * 60 * 1000
        private const val MAX_SEEN_PER_SERVER = 150
        const val OTHER = "Other pages"

        const val PUBLIC_LIST_URL =
            "https://raw.githubusercontent.com/hagezi/dns-blocklists/main/wildcard/light-onlydomains.txt"

        private val HOST_REGEX = Regex("^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$")
        private val WHITESPACE = Regex("\\s+")
        private val STREAM_EXTENSIONS = setOf("m3u8", "mpd", "ts", "m4s", "m4a", "m4v", "aac", "vtt", "srt", "key")

        /** Parses "site", "0.0.0.0 site", "||site^" and "allow site" lines. */
        fun parseList(text: String): Pair<Set<String>, Set<String>> {
            val block = HashSet<String>()
            val allow = HashSet<String>()
            text.lineSequence().forEach { raw ->
                var line = raw.substringBefore('#').trim().lowercase(Locale.US)
                if (line.isEmpty() || line.startsWith("!")) return@forEach
                var isAllow = false
                if (line.startsWith("allow ")) {
                    isAllow = true
                    line = line.removePrefix("allow ").trim()
                } else if (line.startsWith("@@")) {
                    isAllow = true
                    line = line.removePrefix("@@")
                }
                val parts = line.split(WHITESPACE)
                line = parts.last()
                line = line.removePrefix("||").removePrefix("*.").removeSuffix("^")
                    .removePrefix("https://").removePrefix("http://").substringBefore('/').trimEnd('.')
                if (line == "localhost" || !HOST_REGEX.matches(line)) return@forEach
                if (isAllow) allow.add(line) else block.add(line)
            }
            return block to allow
        }

        fun matches(host: String, set: Set<String>): Boolean {
            if (set.isEmpty() || host.indexOf('.') < 0) return false
            var h = host
            while (true) {
                if (set.contains(h)) return true
                val dot = h.indexOf('.')
                if (dot < 0 || h.indexOf('.', dot + 1) < 0) return false
                h = h.substring(dot + 1)
            }
        }

        fun isStreamFile(uri: Uri): Boolean {
            val path = uri.path?.lowercase(Locale.US) ?: return false
            val ext = path.substringAfterLast('/').substringAfterLast('.', "")
            return ext in STREAM_EXTENSIONS
        }

        private fun emptyResponse(uri: Uri): WebResourceResponse {
            val path = uri.path?.lowercase(Locale.US).orEmpty()
            val mime = when {
                path.endsWith(".js") -> "application/javascript"
                path.endsWith(".css") -> "text/css"
                path.endsWith(".json") -> "application/json"
                else -> "text/plain"
            }
            return WebResourceResponse(
                mime,
                "utf-8",
                200,
                "OK",
                mapOf("Access-Control-Allow-Origin" to "*", "Cache-Control" to "no-store"),
                ByteArrayInputStream(ByteArray(0))
            )
        }

        private val MARQUEE_HOSTS = setOf(
            "marquee-movies-tv-streaming.ai.studio",
            "image.tmdb.org",
            "api.themoviedb.org"
        )

        /** The servers' player sites (keep in step with src/providers/adapters.ts). */
        private val PLAYER_NAMES = mapOf(
            "vidlink.pro" to "VidLink",
            "vidsrc.to" to "VidSrc",
            "bingeapi.st" to "BingeAPI",
            "vidrift.net" to "VidRift",
            "ollyembed.pages.dev" to "OllyEmbed",
            "vidsrc.pk" to "VidSrc PK",
            "embedwave.cc" to "EmbedWave",
            "2embed.cc" to "2Embed",
            "viduki.net" to "Viduki",
            "vidcore.org" to "VidCore",
            "smashystream.com" to "SmashyStream"
        )
        private val PLAYER_HOSTS: Set<String> = PLAYER_NAMES.keys

        /** Shared script, font and video infrastructure players rely on. */
        private val NEVER_BLOCK = setOf(
            "accounts.google.com",
            "accounts.youtube.com",
            "youtube.com",
            "youtube-nocookie.com",
            "googlevideo.com",
            "ytimg.com",
            "gstatic.com",
            "googleapis.com",
            "recaptcha.net",
            "jsdelivr.net",
            "cdnjs.cloudflare.com",
            "unpkg.com",
            "jwpcdn.com",
            "challenges.cloudflare.com",
            "github.com",
            "githubusercontent.com",
            "opensubtitles.org",
            "opensubtitles.com"
        )

        /** Always blocked: ad, pop-under, push-ad and adult ad networks seen on embed players. */
        val BUILT_IN_BLOCK: Set<String> = setOf(
            // pop-under / push / redirect networks
            "adsterra.com", "adsterratech.com", "highperformanceformat.com", "profitablegatecpm.com",
            "effectivegatecpm.com", "effectiveratecpm.com", "topcreativeformat.com", "displaycontentnetwork.com",
            "realtimecpm.com", "dolohen.com", "propellerads.com", "propellerclick.com", "propu.sh",
            "onclickads.net", "onclickalgo.com", "onclkds.com", "popads.net", "popcash.net", "poptm.com",
            "popmyads.com", "clickadu.com", "admaven.com", "ad-maven.com", "hilltopads.net", "hilltopads.com",
            "monetag.com", "galaksion.com", "richads.com", "pushame.com", "rollerads.com", "evadav.com",
            "kadam.net", "clickaine.com", "adcash.com", "acint.net", "aclib.net", "a-ads.com",
            "bidvertiser.com", "yllix.com", "coinzilla.com", "admitad.com", "mondiad.net",
            "wpadmngr.com", "zeroredirect.com", "zeroredirect1.com", "dtscout.com", "dtscdn.com",
            "lijit.com", "ad.plus", "pubfuture-ad.com", "adskeeper.com", "adskeeper.co.uk",
            // adult ad networks
            "exoclick.com", "exosrv.com", "exdynsrv.com", "realsrv.com", "magsrv.com", "tsyndicate.com",
            "trafficjunky.net", "trafficjunky.com", "trafficfactory.biz", "trafficstars.com",
            "juicyads.com", "ero-advertising.com", "plugrush.com", "adxpansion.com", "crakrevenue.com",
            "stripchat.com", "stripcdn.com", "chaturbate.com", "livejasmin.com", "bongacams.com",
            "camsoda.com", "imlive.com", "awempire.com", "adspyglass.com", "twinred.com",
            "trafficshop.com", "adultforce.com", "jerkmate.com", "dating.com",
            // display ad networks
            "doubleclick.net", "googlesyndication.com", "googleadservices.com", "adservice.google.com",
            "adnxs.com", "adsrvr.org", "taboola.com", "outbrain.com", "mgid.com", "revcontent.com",
            "criteo.com", "criteo.net", "pubmatic.com", "rubiconproject.com", "openx.net",
            "media.net", "amazon-adsystem.com", "adform.net", "smartadserver.com"
        )
    }
}
