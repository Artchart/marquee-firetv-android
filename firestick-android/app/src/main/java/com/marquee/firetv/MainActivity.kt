package com.marquee.firetv

import android.annotation.SuppressLint
import android.app.UiModeManager
import android.content.Context
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.os.SystemClock
import android.provider.Settings
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.marquee.firetv.update.ApkUpdateInstaller
import com.marquee.firetv.update.GitHubReleaseChecker
import com.marquee.firetv.update.InstallLaunchResult
import com.marquee.firetv.update.ReleaseUpdateInfo
import com.marquee.firetv.update.UpdateCheckResult
import com.marquee.firetv.update.UpdatePreferences
import com.marquee.firetv.update.UpdatePreparationResult
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class MainActivity : AppCompatActivity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var swipeRefresh: SwipeRefreshLayout
    private lateinit var webView: WebView
    private lateinit var btnPhoneMenu: ImageButton
    private lateinit var fullscreenContainer: FrameLayout
    private lateinit var tvPointerView: TvPointerView
    private lateinit var splashOverlay: LinearLayout
    private lateinit var errorOverlay: LinearLayout
    private lateinit var errorMessage: TextView
    private lateinit var btnRetry: Button
    private lateinit var btnGoHome: Button

    private lateinit var updatePrefs: UpdatePreferences
    private lateinit var apkInstaller: ApkUpdateInstaller
    private lateinit var adBlocker: AdBlocker
    private val updateExecutor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val splashFallbackRunnable = Runnable { dismissSplash() }

    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private var initialSplashDismissed = false
    private var lastBackPressedAt = 0L

    private var updatePromptDialog: AlertDialog? = null
    private var downloadDialog: AlertDialog? = null
    private var quickMenuDialog: AlertDialog? = null
    private var activeDownloadCancelFlag: AtomicBoolean? = null
    private var hasTriggeredStartupUpdateCheck = false

    @Volatile
    private var isIframeFocusedByRemote = false

    @Volatile
    private var isIframeMenuOpen = false

    // A control inside the video player is highlighted (Back clears it before leaving fullscreen)
    @Volatile
    private var isIframeControlsActive = false

    @Volatile
    private var isMouseModeEnabled = false

    // The page's full-screen TV player is open: it handles Back (player menu -> highlight ->
    // side menu) and the Menu key (side menu) itself
    @Volatile
    private var isWatchModeActive = false

    private val audioManager: AudioManager? by lazy {
        getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    }

    private val heldPointerDirs = mutableSetOf<Int>()
    private var pointerHoldStartedAt = 0L
    private var lastEdgeScrollAt = 0L

    private val pointerLoopRunnable = object : Runnable {
        override fun run() {
            if (!isTvDevice || !isMouseModeEnabled || heldPointerDirs.isEmpty() || isNativeOverlayVisible()) {
                return
            }
            val density = resources.displayMetrics.density
            val elapsed = (SystemClock.uptimeMillis() - pointerHoldStartedAt).coerceAtLeast(0L)
            val progress = (elapsed / 380f).coerceIn(0f, 1f)
            val speed = (5.5f + progress * 11.5f) * density

            var dx = 0f
            var dy = 0f
            if (heldPointerDirs.contains(KeyEvent.KEYCODE_DPAD_LEFT)) dx -= speed
            if (heldPointerDirs.contains(KeyEvent.KEYCODE_DPAD_RIGHT)) dx += speed
            if (heldPointerDirs.contains(KeyEvent.KEYCODE_DPAD_UP)) dy -= speed
            if (heldPointerDirs.contains(KeyEvent.KEYCODE_DPAD_DOWN)) dy += speed

            if (dx != 0f && dy != 0f) {
                val inv = 0.7071f
                dx *= inv
                dy *= inv
            }

            advanceNativePointer(dx, dy)
            mainHandler.postDelayed(this, 16L)
        }
    }

    private inner class MarqueeNativeBridge {
        @JavascriptInterface
        fun setIframeFocused(focused: Boolean) {
            isIframeFocusedByRemote = focused
            if (!focused) {
                isIframeMenuOpen = false
            }
        }

        @JavascriptInterface
        fun setIframeMenuOpen(open: Boolean) {
            isIframeMenuOpen = open
        }

        @JavascriptInterface
        fun setIframeControlsActive(active: Boolean) {
            isIframeControlsActive = active
        }

        @JavascriptInterface
        fun setWatchMode(active: Boolean) {
            isWatchModeActive = active
        }

        /** Settings page "Check for Updates" button (works with any remote) */
        @JavascriptInterface
        fun checkForUpdates() {
            mainHandler.post {
                if (!isFinishing && !isDestroyed) {
                    this@MainActivity.checkForUpdates(manualCheck = true)
                }
            }
        }

        @JavascriptInterface
        fun getAppVersion(): String = BuildConfig.VERSION_NAME

        /**
         * This TV's fixed ID, so an access code's TV limit counts it once, even after the app is
         * uninstalled and installed again. It is Android's per-app ID: it only means something to
         * this app and says nothing about the person or their Amazon account.
         */
        @JavascriptInterface
        fun getDeviceId(): String =
            try {
                Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID) ?: ""
            } catch (e: Exception) {
                ""
            }

        /** e.g. "Amazon AFTKA" (shown to the owner in Settings → Who's using your codes) */
        @JavascriptInterface
        fun getDeviceName(): String =
            listOf(Build.MANUFACTURER, Build.MODEL)
                .filter { !it.isNullOrBlank() }
                .joinToString(" ")
                .replaceFirstChar { it.uppercase() }
                .take(60)

        /** Frame script: hide boxes (ad frames, banners) that load from a blocked ad site */
        @JavascriptInterface
        fun isAdHost(host: String?): Boolean = adBlocker.isAdHost(host)

        /** OK on a search / text box: show the on-screen keyboard, whatever remote is used */
        @JavascriptInterface
        fun showKeyboard() {
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                if (!webView.hasFocus()) webView.requestFocus()
                val imm = getSystemService(Context.INPUT_METHOD_SERVICE)
                    as? android.view.inputmethod.InputMethodManager
                imm?.showSoftInput(webView, android.view.inputmethod.InputMethodManager.SHOW_IMPLICIT)
            }
        }

        @JavascriptInterface
        fun openAppMenu() {
            mainHandler.post {
                if (!isFinishing && !isDestroyed) {
                    showQuickMenu()
                }
            }
        }

        @JavascriptInterface
        fun setRemoteControlMode(mode: String) {
            val enableMouse = mode == "mouse"
            mainHandler.post {
                if (!isFinishing && !isDestroyed) {
                    applyRemoteControlMode(enableMouse)
                }
            }
        }
    }

    private val startUrl: String = BuildConfig.START_URL

    private val isTvDevice: Boolean by lazy {
        val uiModeManager = getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager
        uiModeManager?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION ||
            packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)
    }

    private val allowedMainFrameHosts = setOf(
        "marquee-movies-tv-streaming.ai.studio",
        "accounts.google.com",
        "accounts.youtube.com"
    )

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        volumeControlStream = AudioManager.STREAM_MUSIC
        applyOrientationForState()
        setContentView(R.layout.activity_main)

        rootContainer = findViewById(R.id.rootContainer)
        swipeRefresh = findViewById(R.id.swipeRefresh)
        webView = findViewById(R.id.webView)
        btnPhoneMenu = findViewById(R.id.btnPhoneMenu)
        fullscreenContainer = findViewById(R.id.fullscreenContainer)
        tvPointerView = findViewById(R.id.tvPointerView)
        splashOverlay = findViewById(R.id.splashOverlay)
        errorOverlay = findViewById(R.id.errorOverlay)
        errorMessage = findViewById(R.id.errorMessage)
        btnRetry = findViewById(R.id.btnRetry)
        btnGoHome = findViewById(R.id.btnGoHome)

        updatePrefs = UpdatePreferences(this)
        apkInstaller = ApkUpdateInstaller(this)
        adBlocker = AdBlocker(this, BuildConfig.GITHUB_REPO.trim())
        adBlocker.start()

        setupWindowInsets()
        applySystemUiMode()
        configurePhoneControls()

        btnRetry.setOnClickListener {
            errorOverlay.visibility = View.GONE
            updatePhoneControlsVisibility()
            webView.reload()
            webView.requestFocus()
        }

        btnGoHome.setOnClickListener {
            errorOverlay.visibility = View.GONE
            updatePhoneControlsVisibility()
            webView.loadUrl(startUrl)
            webView.requestFocus()
        }

        configureWebView()
        registerBackNavigation()

        mainHandler.postDelayed(splashFallbackRunnable, SPLASH_FALLBACK_TIMEOUT_MS)

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            webView.loadUrl(startUrl)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        applySystemUiMode()
        updatePhoneControlsVisibility()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            applySystemUiMode()
        }
    }

    private fun applyOrientationForState() {
        val desired = if (isTvDevice || customView != null) {
            ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        } else {
            ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        }
        if (requestedOrientation != desired) {
            requestedOrientation = desired
        }
    }

    private fun setupWindowInsets() {
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { _, insets ->
            if (isTvDevice || customView != null) {
                swipeRefresh.setPadding(0, 0, 0, 0)
            } else {
                val bars = insets.getInsets(
                    WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
                )
                swipeRefresh.setPadding(bars.left, bars.top, bars.right, bars.bottom)

                val density = resources.displayMetrics.density
                val lp = btnPhoneMenu.layoutParams as? ViewGroup.MarginLayoutParams
                if (lp != null) {
                    lp.bottomMargin = (72 * density).toInt() + bars.bottom
                    lp.setMarginEnd((14 * density).toInt() + bars.right)
                    btnPhoneMenu.layoutParams = lp
                }
            }
            insets
        }
    }

    private fun configurePhoneControls() {
        if (isTvDevice) {
            swipeRefresh.isEnabled = false
            swipeRefresh.isFocusable = false
            swipeRefresh.isFocusableInTouchMode = false
            swipeRefresh.descendantFocusability = ViewGroup.FOCUS_AFTER_DESCENDANTS
            btnPhoneMenu.visibility = View.GONE
            return
        }

        swipeRefresh.isEnabled = true
        swipeRefresh.setColorSchemeColors(0xFFE50914.toInt())
        swipeRefresh.setProgressBackgroundColorSchemeColor(0xFF141418.toInt())
        swipeRefresh.setOnChildScrollUpCallback { _, _ ->
            isTvDevice ||
                customView != null ||
                isCurrentlyWatchingVideo() ||
                webView.scrollY > 0 ||
                webView.canScrollVertically(-1)
        }
        swipeRefresh.setOnRefreshListener {
            errorOverlay.visibility = View.GONE
            webView.reload()
        }

        btnPhoneMenu.setOnClickListener {
            showQuickMenu()
        }
        updatePhoneControlsVisibility()
    }

    private fun updatePhoneControlsVisibility() {
        if (isTvDevice) {
            btnPhoneMenu.visibility = View.GONE
            swipeRefresh.isEnabled = false
            return
        }

        val inFullscreen = customView != null
        swipeRefresh.isEnabled = !inFullscreen

        val isLandscapeWatch =
            resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE &&
                isCurrentlyWatchingVideo()
        val shouldShowMenu = !inFullscreen &&
            !isLandscapeWatch &&
            splashOverlay.visibility != View.VISIBLE &&
            errorOverlay.visibility != View.VISIBLE
        btnPhoneMenu.visibility = if (shouldShowMenu) View.VISIBLE else View.GONE
    }

    private fun updateKeepScreenOn() {
        if (isTvDevice || isCurrentlyWatchingVideo()) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    private fun applySystemUiMode() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        @Suppress("DEPRECATION")
        window.statusBarColor = 0xFF08080A.toInt()
        @Suppress("DEPRECATION")
        window.navigationBarColor = 0xFF08080A.toInt()

        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.isAppearanceLightStatusBars = false
        controller.isAppearanceLightNavigationBars = false

        if (isTvDevice || customView != null) {
            controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())

            @Suppress("DEPRECATION")
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
                window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN)
                window.decorView.systemUiVisibility = (
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        or View.SYSTEM_UI_FLAG_FULLSCREEN
                        or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                )
            }
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())

            @Suppress("DEPRECATION")
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
                window.clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN)
                window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_VISIBLE
            }
        }

        updateKeepScreenOn()
        if (this::rootContainer.isInitialized) {
            ViewCompat.requestApplyInsets(rootContainer)
        }
    }

    /**
     * Injects assets/marquee_frame.js into every frame, including cross-origin provider players,
     * so the remote works the same in all of them (OK = play/pause, Left/Right = skip, Up/Down =
     * show controls) and the Marquee page can drive playback for any provider.
     */
    private fun installRemoteBridge() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return
        try {
            val script = assets.open("marquee_frame.js").bufferedReader().use { it.readText() }
            WebViewCompat.addDocumentStartJavaScript(webView, script, setOf("*"))
        } catch (e: Exception) {
            // Bridge is an enhancement: without it the players keep their own key handling
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)

        // Keep the default layer type: forcing LAYER_TYPE_HARDWARE renders the WebView into an
        // offscreen buffer that embedded <video> surfaces don't reach on Fire TV, which plays
        // audio over a black picture. The window is already hardware accelerated (manifest).
        webView.setLayerType(View.LAYER_TYPE_NONE, null)
        webView.isFocusable = true
        webView.isFocusableInTouchMode = true
        webView.addJavascriptInterface(MarqueeNativeBridge(), "MarqueeNative")

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            loadsImagesAutomatically = true
            useWideViewPort = true
            loadWithOverviewMode = true
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(true)
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            allowFileAccess = false
            allowContentAccess = true
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            cacheMode = WebSettings.LOAD_DEFAULT
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                safeBrowsingEnabled = true
            }

            // Strip "; wv" token so embedded video providers do not reject Android WebView
            val defaultUa = userAgentString ?: ""
            userAgentString = defaultUa.replace("; wv", "")
        }

        installRemoteBridge()

        webView.webViewClient = object : WebViewClient() {
            // Every request, including those inside the players' frames: cancel ad networks
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                return try {
                    adBlocker.intercept(request)
                } catch (e: Exception) {
                    null
                }
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase() ?: ""

                // Block non-web schemes (intent://, market://, tel:, mailto:) triggered by embed ads
                if (scheme != "http" && scheme != "https") {
                    return true
                }

                // Allow embedded player iframes to load their documented player origins freely
                if (!request.isForMainFrame) {
                    return false
                }

                val host = uri.host?.lowercase() ?: ""
                val isAllowedHost = allowedMainFrameHosts.any { allowed ->
                    host == allowed || host.endsWith(".$allowed")
                }

                // Keep top-level navigation inside Marquee so third-party player popups cannot hijack the screen
                return !isAllowedHost
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                isIframeFocusedByRemote = false
                isWatchModeActive = false
                isIframeMenuOpen = false
                errorOverlay.visibility = View.GONE
                injectTvFlagIfNeeded(view)
                updateKeepScreenOn()
                updatePhoneControlsVisibility()
            }

            override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
                super.doUpdateVisitedHistory(view, url, isReload)
                isIframeFocusedByRemote = false
                isIframeMenuOpen = false
                // Keep screen awake & button layout accurate across SPA route transitions (/watch/ <-> /)
                updateKeepScreenOn()
                updatePhoneControlsVisibility()
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                swipeRefresh.isRefreshing = false
                dismissSplash()
                injectTvFlagIfNeeded(view)
                webView.requestFocus()
                updateKeepScreenOn()
                updatePhoneControlsVisibility()

                if (!hasTriggeredStartupUpdateCheck) {
                    hasTriggeredStartupUpdateCheck = true
                    updateExecutor.execute {
                        apkInstaller.cleanupOutdatedDownloads(BuildConfig.VERSION_CODE.toLong())
                    }
                    checkForUpdates(manualCheck = false)
                }
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame == true) {
                    swipeRefresh.isRefreshing = false
                    dismissSplash()
                    val reason = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        error?.description?.toString()
                    } else {
                        null
                    }
                    errorMessage.text = if (!reason.isNullOrBlank()) {
                        getString(R.string.error_with_reason, reason)
                    } else {
                        getString(R.string.error_subtitle)
                    }
                    errorOverlay.visibility = View.VISIBLE
                    updatePhoneControlsVisibility()
                    btnRetry.requestFocus()
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                super.onProgressChanged(view, newProgress)
                if (newProgress >= 85) {
                    dismissSplash()
                }
            }

            // Block window.open / target="_blank" popup windows from embedded video players
            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message?
            ): Boolean {
                return false
            }

            override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                if (view == null) return
                if (customView != null) {
                    callback?.onCustomViewHidden()
                    return
                }

                customView = view
                customViewCallback = callback
                swipeRefresh.isRefreshing = false

                fullscreenContainer.addView(
                    view,
                    FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT
                    )
                )
                fullscreenContainer.visibility = View.VISIBLE
                fullscreenContainer.isFocusable = true
                fullscreenContainer.isFocusableInTouchMode = true
                fullscreenContainer.descendantFocusability = ViewGroup.FOCUS_AFTER_DESCENDANTS
                swipeRefresh.visibility = View.GONE
                fullscreenContainer.requestFocus()

                applyOrientationForState()
                applySystemUiMode()
                updatePhoneControlsVisibility()
            }

            override fun onHideCustomView() {
                exitHtmlFullscreen()
            }
        }
    }

    private fun injectTvFlagIfNeeded(view: WebView?) {
        if (!isTvDevice || view == null) return
        view.evaluateJavascript(
            "(function(){window.__MARQUEE_IS_TV__=true;window.__MARQUEE_NATIVE_POINTER__=true;window.dispatchEvent(new CustomEvent('marquee:tv-detected'));})();",
            null
        )
    }

    private fun isNativeOverlayVisible(): Boolean {
        return splashOverlay.visibility == View.VISIBLE ||
            errorOverlay.visibility == View.VISIBLE ||
            updatePromptDialog?.isShowing == true ||
            downloadDialog?.isShowing == true ||
            quickMenuDialog?.isShowing == true
    }

    private fun updateNativePointerVisibility() {
        if (!this::tvPointerView.isInitialized) return
        val shouldShow = isTvDevice && isMouseModeEnabled && !isNativeOverlayVisible()
        if (shouldShow) {
            if (tvPointerView.visibility != View.VISIBLE) {
                tvPointerView.visibility = View.VISIBLE
                tvPointerView.post {
                    tvPointerView.ensureInitialized()
                    tvPointerView.invalidate()
                }
            }
        } else {
            heldPointerDirs.clear()
            mainHandler.removeCallbacks(pointerLoopRunnable)
            tvPointerView.visibility = View.GONE
        }
    }

    private fun applyRemoteControlMode(enableMouse: Boolean) {
        isMouseModeEnabled = enableMouse
        updateNativePointerVisibility()
        if (!enableMouse && isTvDevice && !isNativeOverlayVisible()) {
            if (customView != null) {
                fullscreenContainer.requestFocus()
            } else {
                webView.requestFocus()
            }
        }
    }

    private fun advanceNativePointer(dx: Float, dy: Float) {
        if (!this::tvPointerView.isInitialized) return
        tvPointerView.moveBy(dx, dy)
        val px = tvPointerView.pointerX
        val py = tvPointerView.pointerY
        val density = resources.displayMetrics.density
        val now = SystemClock.uptimeMillis()

        val targetView: View = if (customView != null) fullscreenContainer else webView
        val ptrLoc = IntArray(2)
        val targetLoc = IntArray(2)
        tvPointerView.getLocationInWindow(ptrLoc)
        targetView.getLocationInWindow(targetLoc)
        val localX = (px + ptrLoc[0] - targetLoc[0]).coerceIn(0f, targetView.width.toFloat().coerceAtLeast(1f))
        val localY = (py + ptrLoc[1] - targetLoc[1]).coerceIn(0f, targetView.height.toFloat().coerceAtLeast(1f))

        val hoverEvent = MotionEvent.obtain(now, now, MotionEvent.ACTION_HOVER_MOVE, localX, localY, 0)
        hoverEvent.source = InputDevice.SOURCE_MOUSE
        targetView.dispatchGenericMotionEvent(hoverEvent)
        hoverEvent.recycle()

        if (customView == null && now - lastEdgeScrollAt >= 45L) {
            val viewW = tvPointerView.width.toFloat()
            val viewH = tvPointerView.height.toFloat()
            if (dy < 0f && py <= 76f * density) {
                lastEdgeScrollAt = now
                webView.evaluateJavascript("window.scrollBy(0, -48);", null)
            } else if (dy > 0f && py >= viewH - 64f * density) {
                lastEdgeScrollAt = now
                webView.evaluateJavascript("window.scrollBy(0, 48);", null)
            } else if ((dx < 0f && px <= 56f * density) || (dx > 0f && px >= viewW - 56f * density)) {
                lastEdgeScrollAt = now
                val cssX = (localX / density).toInt()
                val cssY = (localY / density).toInt()
                val dirSign = if (dx < 0f) -240 else 240
                webView.evaluateJavascript(
                    "(function(){var el=document.elementFromPoint($cssX,$cssY);var r=el&&el.closest('[data-tv-row],.overflow-x-auto');if(r&&r.scrollWidth>r.clientWidth){r.scrollBy({left:$dirSign,behavior:'smooth'});}})();",
                    null
                )
            }
        }
    }

    private fun performNativePointerClick() {
        if (!this::tvPointerView.isInitialized) return
        tvPointerView.ensureInitialized()
        tvPointerView.triggerClickFeedback()

        val targetView: View = if (customView != null) fullscreenContainer else webView
        val ptrLoc = IntArray(2)
        val targetLoc = IntArray(2)
        tvPointerView.getLocationInWindow(ptrLoc)
        targetView.getLocationInWindow(targetLoc)

        val localX = (tvPointerView.pointerX + ptrLoc[0] - targetLoc[0])
            .coerceIn(0f, targetView.width.toFloat().coerceAtLeast(1f))
        val localY = (tvPointerView.pointerY + ptrLoc[1] - targetLoc[1])
            .coerceIn(0f, targetView.height.toFloat().coerceAtLeast(1f))

        val downTime = SystemClock.uptimeMillis()
        val downEvent = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, localX, localY, 0)
        downEvent.source = InputDevice.SOURCE_TOUCHSCREEN
        targetView.dispatchTouchEvent(downEvent)
        downEvent.recycle()

        mainHandler.postDelayed({
            if (isFinishing || isDestroyed) return@postDelayed
            val upTime = SystemClock.uptimeMillis()
            val upEvent = MotionEvent.obtain(downTime, upTime, MotionEvent.ACTION_UP, localX, localY, 0)
            upEvent.source = InputDevice.SOURCE_TOUCHSCREEN
            targetView.dispatchTouchEvent(upEvent)
            upEvent.recycle()
        }, 28L)
    }

    private fun isCurrentlyWatchingVideo(): Boolean {
        if (customView != null) return true
        val currentUrl = webView.url ?: return false
        return currentUrl.contains("/watch/")
    }

    private fun checkForUpdates(manualCheck: Boolean) {
        val repoSlug = BuildConfig.GITHUB_REPO.trim()
        if (repoSlug.isEmpty()) {
            if (manualCheck) {
                Toast.makeText(
                    this,
                    R.string.update_unavailable,
                    Toast.LENGTH_SHORT
                ).show()
            }
            return
        }

        if (manualCheck) {
            Toast.makeText(this, R.string.update_checking, Toast.LENGTH_SHORT).show()
        }

        updateExecutor.execute {
            val checker = GitHubReleaseChecker(
                githubRepo = repoSlug,
                installedVersionCode = BuildConfig.VERSION_CODE,
                installedVersionName = BuildConfig.VERSION_NAME
            )
            val result = checker.checkForUpdate()

            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread

                when (result) {
                    is UpdateCheckResult.UpToDate -> {
                        if (manualCheck) {
                            Toast.makeText(
                                this,
                                getString(R.string.update_up_to_date, BuildConfig.VERSION_NAME),
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                    }
                    is UpdateCheckResult.Error -> {
                        if (manualCheck) {
                            Toast.makeText(
                                this,
                                R.string.update_unavailable,
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                    }
                    is UpdateCheckResult.UpdateAvailable -> {
                        val update = result.info
                        if (!manualCheck) {
                            if (updatePrefs.isVersionDismissed(update.versionName)) {
                                return@runOnUiThread
                            }
                            // Never interrupt active movie or TV episode playback
                            if (isCurrentlyWatchingVideo()) {
                                return@runOnUiThread
                            }
                        }
                        showUpdatePromptDialog(update)
                    }
                }
            }
        }
    }

    private fun showUpdatePromptDialog(update: ReleaseUpdateInfo) {
        if (updatePromptDialog?.isShowing == true || downloadDialog?.isShowing == true) {
            return
        }

        val message = getString(
            R.string.update_available_message,
            BuildConfig.VERSION_NAME,
            update.versionName
        )

        val dialog = AlertDialog.Builder(this, R.style.Theme_Marquee_Dialog)
            .setTitle(R.string.update_available_title)
            .setMessage(message)
            .setCancelable(true)
            .setPositiveButton(R.string.update_now) { _, _ ->
                startUpdateDownload(update)
            }
            .setNegativeButton(R.string.update_later) { _, _ ->
                updatePrefs.markVersionDismissed(update.versionName)
            }
            .create()

        updatePromptDialog = dialog
        dialog.show()
        dialog.getButton(AlertDialog.BUTTON_POSITIVE)?.requestFocus()
    }

    private fun startUpdateDownload(update: ReleaseUpdateInfo) {
        val cancelFlag = AtomicBoolean(false)
        activeDownloadCancelFlag = cancelFlag

        val padding = (24 * resources.displayMetrics.density).toInt()
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(padding, padding, padding, padding / 2)
        }
        val statusText = TextView(this).apply {
            text = getString(R.string.update_downloading_indeterminate)
            textSize = 15f
            setTextColor(0xFFFFFFFF.toInt())
        }
        val progressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = update.apkSizeBytes <= 0
            max = 100
            progress = 0
        }
        val barParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply {
            topMargin = (14 * resources.displayMetrics.density).toInt()
        }
        container.addView(statusText)
        container.addView(progressBar, barParams)

        val dialog = AlertDialog.Builder(this, R.style.Theme_Marquee_Dialog)
            .setTitle(getString(R.string.update_downloading_title, update.versionName))
            .setView(container)
            .setCancelable(false)
            .setNegativeButton(R.string.update_cancel) { _, _ ->
                cancelFlag.set(true)
            }
            .create()

        downloadDialog = dialog
        dialog.show()
        dialog.getButton(AlertDialog.BUTTON_NEGATIVE)?.requestFocus()

        updateExecutor.execute {
            val result = apkInstaller.downloadAndVerify(update, cancelFlag) { percent ->
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    progressBar.isIndeterminate = false
                    progressBar.progress = percent
                    statusText.text = getString(R.string.update_downloading_progress, percent)
                }
            }

            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                downloadDialog?.dismiss()
                downloadDialog = null
                activeDownloadCancelFlag = null

                when (result) {
                    is UpdatePreparationResult.ReadyToInstall -> {
                        launchUpdateInstaller(
                            apkFile = result.apkFile,
                            targetVersionName = update.versionName,
                            targetVersionCode = result.archiveVersionCode
                        )
                    }
                    is UpdatePreparationResult.Failed -> {
                        val failedDialog = AlertDialog.Builder(this, R.style.Theme_Marquee_Dialog)
                            .setTitle(R.string.update_failed_title)
                            .setMessage(result.message)
                            .setPositiveButton(android.R.string.ok, null)
                            .create()
                        failedDialog.show()
                        failedDialog.getButton(AlertDialog.BUTTON_POSITIVE)?.requestFocus()
                    }
                    is UpdatePreparationResult.Cancelled -> {
                        // User cancelled cleanly; existing app stays untouched
                    }
                }
            }
        }
    }

    private fun launchUpdateInstaller(
        apkFile: File,
        targetVersionName: String,
        targetVersionCode: Long
    ) {
        when (val launch = apkInstaller.launchSystemInstaller(apkFile)) {
            is InstallLaunchResult.Launched -> {
                updatePrefs.clearPendingInstall()
            }
            is InstallLaunchResult.NeedsInstallPermission -> {
                updatePrefs.savePendingInstall(
                    apkPath = apkFile.absolutePath,
                    versionName = targetVersionName,
                    versionCode = targetVersionCode
                )
                val permDialog = AlertDialog.Builder(this, R.style.Theme_Marquee_Dialog)
                    .setTitle(R.string.update_permission_title)
                    .setMessage(getString(R.string.update_permission_message, targetVersionName))
                    .setPositiveButton(R.string.update_open_settings) { _, _ ->
                        val launched = apkInstaller.tryLaunchInstallPermissionSettings()
                        if (!launched) {
                            updatePrefs.clearPendingInstall()
                            val manualDialog = AlertDialog.Builder(this, R.style.Theme_Marquee_Dialog)
                                .setTitle(R.string.update_permission_manual_title)
                                .setMessage(R.string.update_permission_manual_message)
                                .setPositiveButton(android.R.string.ok, null)
                                .create()
                            manualDialog.show()
                            manualDialog.getButton(AlertDialog.BUTTON_POSITIVE)?.requestFocus()
                        }
                    }
                    .setNegativeButton(R.string.update_later) { _, _ ->
                        updatePrefs.clearPendingInstall()
                    }
                    .create()
                permDialog.show()
                permDialog.getButton(AlertDialog.BUTTON_POSITIVE)?.requestFocus()
            }
            is InstallLaunchResult.Failed -> {
                updatePrefs.clearPendingInstall()
                val failDialog = AlertDialog.Builder(this, R.style.Theme_Marquee_Dialog)
                    .setTitle(R.string.update_failed_title)
                    .setMessage(launch.message)
                    .setPositiveButton(android.R.string.ok, null)
                    .create()
                failDialog.show()
                failDialog.getButton(AlertDialog.BUTTON_POSITIVE)?.requestFocus()
            }
        }
    }

    private fun exitHtmlFullscreen() {
        val view = customView ?: return
        fullscreenContainer.removeView(view)
        fullscreenContainer.visibility = View.GONE
        swipeRefresh.visibility = View.VISIBLE
        customViewCallback?.onCustomViewHidden()
        customView = null
        customViewCallback = null
        isIframeControlsActive = false
        webView.requestFocus()
        webView.evaluateJavascript(
            "window.dispatchEvent(new CustomEvent('marquee:sync-player-focus'));",
            null
        )

        applyOrientationForState()
        applySystemUiMode()
        updatePhoneControlsVisibility()
    }

    private fun dismissSplash() {
        mainHandler.removeCallbacks(splashFallbackRunnable)
        if (initialSplashDismissed) return
        initialSplashDismissed = true
        splashOverlay.animate()
            .alpha(0f)
            .setDuration(220)
            .withEndAction {
                splashOverlay.visibility = View.GONE
                updatePhoneControlsVisibility()
                updateNativePointerVisibility()
            }
            .start()
    }

    private fun registerBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    customView != null && (isIframeControlsActive || isIframeMenuOpen) -> {
                        // Player's own fullscreen: Back first closes its menu / clears the highlighted
                        // control (volume, CC...); the next Back leaves fullscreen
                        isIframeControlsActive = false
                        isIframeMenuOpen = false
                        webView.evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('marquee:player-back'));",
                            null
                        )
                    }
                    customView != null -> {
                        exitHtmlFullscreen()
                    }
                    isIframeFocusedByRemote && isIframeMenuOpen -> {
                        webView.requestFocus()
                        webView.evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('marquee:close-player-menu'));",
                            null
                        )
                    }
                    isWatchModeActive && !isNativeOverlayVisible() -> {
                        // The TV player decides: close player menu / clear highlight / side menu
                        webView.evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('marquee:exit-player-focus'));",
                            null
                        )
                    }
                    isIframeFocusedByRemote -> {
                        isIframeFocusedByRemote = false
                        isIframeMenuOpen = false
                        webView.requestFocus()
                        webView.evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('marquee:exit-player-focus'));",
                            null
                        )
                    }
                    errorOverlay.visibility == View.VISIBLE && webView.canGoBack() -> {
                        errorOverlay.visibility = View.GONE
                        updatePhoneControlsVisibility()
                        webView.goBack()
                    }
                    webView.canGoBack() -> {
                        webView.goBack()
                    }
                    else -> {
                        val now = System.currentTimeMillis()
                        if (now - lastBackPressedAt < 2000L) {
                            finish()
                        } else {
                            lastBackPressedAt = now
                            Toast.makeText(
                                this@MainActivity,
                                getString(R.string.press_back_again_to_exit),
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                    }
                }
            }
        })
    }

    private fun handleHardwareVolumeKey(event: KeyEvent): Boolean {
        if (isNativeOverlayVisible()) return false
        val am = audioManager ?: return false
        // On HDMI-CEC / IR TV-controlled Fire TVs, volume is fixed at the Android stream layer
        // and Fire OS handles volume keys natively; only intervene when Android stream volume is adjustable.
        if (am.isVolumeFixed) return false

        when (event.keyCode) {
            KeyEvent.KEYCODE_VOLUME_UP -> {
                if (event.action == KeyEvent.ACTION_DOWN) {
                    am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_RAISE, AudioManager.FLAG_SHOW_UI)
                }
                return true
            }
            KeyEvent.KEYCODE_VOLUME_DOWN -> {
                if (event.action == KeyEvent.ACTION_DOWN) {
                    am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_LOWER, AudioManager.FLAG_SHOW_UI)
                }
                return true
            }
            KeyEvent.KEYCODE_VOLUME_MUTE -> {
                if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_TOGGLE_MUTE, AudioManager.FLAG_SHOW_UI)
                    } else {
                        @Suppress("DEPRECATION")
                        val nextMuted = !am.isStreamMute(AudioManager.STREAM_MUSIC)
                        @Suppress("DEPRECATION")
                        am.setStreamMute(AudioManager.STREAM_MUSIC, nextMuted)
                    }
                }
                return true
            }
            else -> return false
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (handleHardwareVolumeKey(event)) {
            return true
        }
        if (isTvDevice && isMouseModeEnabled && !isNativeOverlayVisible()) {
            when (event.keyCode) {
                KeyEvent.KEYCODE_DPAD_UP,
                KeyEvent.KEYCODE_DPAD_DOWN,
                KeyEvent.KEYCODE_DPAD_LEFT,
                KeyEvent.KEYCODE_DPAD_RIGHT -> {
                    if (event.action == KeyEvent.ACTION_DOWN) {
                        if (heldPointerDirs.add(event.keyCode)) {
                            if (heldPointerDirs.size == 1) {
                                pointerHoldStartedAt = SystemClock.uptimeMillis()
                                mainHandler.removeCallbacks(pointerLoopRunnable)
                                mainHandler.postDelayed(pointerLoopRunnable, 16L)
                            }
                            val step = 12f * resources.displayMetrics.density
                            val dx = when (event.keyCode) {
                                KeyEvent.KEYCODE_DPAD_LEFT -> -step
                                KeyEvent.KEYCODE_DPAD_RIGHT -> step
                                else -> 0f
                            }
                            val dy = when (event.keyCode) {
                                KeyEvent.KEYCODE_DPAD_UP -> -step
                                KeyEvent.KEYCODE_DPAD_DOWN -> step
                                else -> 0f
                            }
                            advanceNativePointer(dx, dy)
                        }
                    } else if (event.action == KeyEvent.ACTION_UP) {
                        heldPointerDirs.remove(event.keyCode)
                        if (heldPointerDirs.isEmpty()) {
                            mainHandler.removeCallbacks(pointerLoopRunnable)
                        }
                    }
                    return true
                }
                KeyEvent.KEYCODE_DPAD_CENTER,
                KeyEvent.KEYCODE_ENTER,
                KeyEvent.KEYCODE_NUMPAD_ENTER -> {
                    if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
                        performNativePointerClick()
                    }
                    return true
                }
            }
        }

        if (event.action == KeyEvent.ACTION_DOWN) {
            if (isTvDevice &&
                !isMouseModeEnabled &&
                !isNativeOverlayVisible() &&
                customView == null
            ) {
                when (event.keyCode) {
                    KeyEvent.KEYCODE_DPAD_UP,
                    KeyEvent.KEYCODE_DPAD_DOWN,
                    KeyEvent.KEYCODE_DPAD_LEFT,
                    KeyEvent.KEYCODE_DPAD_RIGHT,
                    KeyEvent.KEYCODE_DPAD_CENTER,
                    KeyEvent.KEYCODE_ENTER,
                    KeyEvent.KEYCODE_NUMPAD_ENTER,
                    KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
                    KeyEvent.KEYCODE_MEDIA_PLAY,
                    KeyEvent.KEYCODE_MEDIA_PAUSE,
                    KeyEvent.KEYCODE_MEDIA_FAST_FORWARD,
                    KeyEvent.KEYCODE_MEDIA_REWIND -> {
                        if (!webView.hasFocus()) {
                            webView.requestFocus()
                        }
                    }
                }
            }

            if (event.keyCode == KeyEvent.KEYCODE_MENU) {
                if (isWatchModeActive && !isNativeOverlayVisible() && customView == null) {
                    if (event.repeatCount == 0) {
                        webView.evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('marquee:menu-key'));",
                            null
                        )
                    }
                } else {
                    showQuickMenu()
                }
                return true
            }
        }
        return super.dispatchKeyEvent(event)
    }

    private fun showQuickMenu() {
        heldPointerDirs.clear()
        mainHandler.removeCallbacks(pointerLoopRunnable)

        val switchModeLabel = if (isMouseModeEnabled) {
            getString(R.string.menu_switch_to_button)
        } else {
            getString(R.string.menu_switch_to_mouse)
        }

        val items = arrayOf(
            getString(R.string.menu_home),
            getString(R.string.menu_search),
            getString(R.string.menu_reload),
            switchModeLabel,
            getString(R.string.menu_check_updates),
            getString(R.string.menu_clear_cache),
            getString(R.string.menu_ad_blocking),
            getString(R.string.menu_exit)
        )

        val menuDialog = AlertDialog.Builder(this, R.style.Theme_Marquee_Dialog)
            .setTitle("${getString(R.string.app_name)} (v${BuildConfig.VERSION_NAME})")
            .setItems(items) { _, which ->
                when (which) {
                    0 -> {
                        errorOverlay.visibility = View.GONE
                        updatePhoneControlsVisibility()
                        webView.loadUrl(startUrl)
                        webView.requestFocus()
                    }
                    1 -> {
                        errorOverlay.visibility = View.GONE
                        updatePhoneControlsVisibility()
                        val searchUrl = Uri.parse(startUrl).buildUpon().appendPath("search").build().toString()
                        webView.loadUrl(searchUrl)
                        webView.requestFocus()
                    }
                    2 -> {
                        errorOverlay.visibility = View.GONE
                        updatePhoneControlsVisibility()
                        webView.reload()
                        webView.requestFocus()
                    }
                    3 -> {
                        val nextMode = if (isMouseModeEnabled) "button" else "mouse"
                        applyRemoteControlMode(nextMode == "mouse")
                        webView.evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('marquee:set-control-mode',{detail:'$nextMode'}));",
                            null
                        )
                    }
                    4 -> {
                        checkForUpdates(manualCheck = true)
                    }
                    5 -> {
                        errorOverlay.visibility = View.GONE
                        updatePhoneControlsVisibility()
                        webView.clearCache(true)
                        webView.reload()
                        webView.requestFocus()
                        Toast.makeText(this, R.string.cache_cleared, Toast.LENGTH_SHORT).show()
                    }
                    6 -> mainHandler.post { showAdBlockMenu() }
                    7 -> finish()
                }
            }
            .setNegativeButton(R.string.menu_close, null)
            .create()
        quickMenuDialog = menuDialog
        updateNativePointerVisibility()
        menuDialog.setOnDismissListener {
            if (quickMenuDialog === menuDialog) quickMenuDialog = null
            updateNativePointerVisibility()
            if (!isFinishing && !isDestroyed && errorOverlay.visibility != View.VISIBLE && !isMouseModeEnabled) {
                webView.requestFocus()
            }
        }
        menuDialog.show()
    }

    // ---------- ad blocking menu ----------

    private fun showAdDialog(builder: AlertDialog.Builder) {
        val dialog = builder.create()
        quickMenuDialog = dialog
        updateNativePointerVisibility()
        dialog.setOnDismissListener {
            if (quickMenuDialog === dialog) quickMenuDialog = null
            updateNativePointerVisibility()
            if (!isFinishing && !isDestroyed && errorOverlay.visibility != View.VISIBLE && !isMouseModeEnabled) {
                webView.requestFocus()
            }
        }
        dialog.show()
    }

    private fun showAdBlockMenu() {
        if (isFinishing || isDestroyed) return
        val reports = adBlocker.reports()
        val blockedTotal = reports.sumOf { it.blocked }
        val status = getString(
            R.string.adblock_status,
            if (adBlocker.enabled) getString(R.string.adblock_on) else getString(R.string.adblock_off),
            blockedTotal,
            adBlocker.publicListSize + AdBlocker.BUILT_IN_BLOCK.size,
            adBlocker.ownerListSize,
            adBlocker.deviceBlockedSites().size
        )
        val items = arrayOf(
            if (adBlocker.enabled) getString(R.string.adblock_turn_off) else getString(R.string.adblock_turn_on),
            getString(R.string.adblock_sites_seen),
            getString(R.string.adblock_device_list),
            getString(R.string.adblock_update_lists)
        )
        showAdDialog(
            AlertDialog.Builder(this, R.style.Theme_Marquee_Dialog)
                .setTitle(status)
                .setItems(items) { _, which ->
                    when (which) {
                        0 -> {
                            adBlocker.setEnabled(!adBlocker.enabled)
                            webView.reload()
                            Toast.makeText(
                                this,
                                if (adBlocker.enabled) R.string.adblock_now_on else R.string.adblock_now_off,
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                        1 -> mainHandler.post { showSitesSeenServers() }
                        2 -> mainHandler.post { showDeviceBlockedSites() }
                        3 -> {
                            Toast.makeText(this, R.string.adblock_updating, Toast.LENGTH_SHORT).show()
                            adBlocker.refreshLists(force = true) { ok ->
                                runOnUiThread {
                                    if (isFinishing || isDestroyed) return@runOnUiThread
                                    Toast.makeText(
                                        this,
                                        if (ok) getString(R.string.adblock_updated, adBlocker.publicListSize + AdBlocker.BUILT_IN_BLOCK.size, adBlocker.ownerListSize)
                                        else getString(R.string.adblock_update_failed),
                                        Toast.LENGTH_LONG
                                    ).show()
                                }
                            }
                        }
                    }
                }
                .setNegativeButton(R.string.menu_close, null)
        )
    }

    /** Which server's sites to look at (the servers watched since the app started). */
    private fun showSitesSeenServers() {
        if (isFinishing || isDestroyed) return
        val reports = adBlocker.reports()
        if (reports.isEmpty()) {
            Toast.makeText(this, R.string.adblock_nothing_seen, Toast.LENGTH_LONG).show()
            return
        }
        val labels = reports.map {
            getString(R.string.adblock_server_line, it.server, it.blocked, it.seen.size)
        }.toTypedArray()
        showAdDialog(
            AlertDialog.Builder(this, R.style.Theme_Marquee_Dialog)
                .setTitle(R.string.adblock_pick_server)
                .setItems(labels) { _, which -> mainHandler.post { showSitesSeen(reports[which]) } }
                .setNeutralButton(R.string.adblock_clear_report) { _, _ -> adBlocker.clearReports() }
                .setNegativeButton(R.string.menu_close, null)
        )
    }

    /** The other sites a server loaded that were not blocked: tick ad sites to block them. */
    private fun showSitesSeen(report: AdBlocker.ServerReport) {
        if (isFinishing || isDestroyed) return
        if (report.seen.isEmpty()) {
            Toast.makeText(this, R.string.adblock_nothing_seen, Toast.LENGTH_LONG).show()
            return
        }
        val hosts = report.seen.map { it.first }
        val labels = report.seen.map { "${it.first}  (${it.second})" }.toTypedArray()
        val checked = BooleanArray(hosts.size)
        showAdDialog(
            AlertDialog.Builder(this, R.style.Theme_Marquee_Dialog)
                .setTitle(getString(R.string.adblock_seen_title, report.server, report.blocked))
                .setMultiChoiceItems(labels, checked) { _, which, isChecked -> checked[which] = isChecked }
                .setPositiveButton(R.string.adblock_block_ticked) { _, _ ->
                    val picked = hosts.filterIndexed { i, _ -> checked[i] }
                    if (picked.isNotEmpty()) {
                        adBlocker.blockOnThisDevice(picked)
                        Toast.makeText(this, getString(R.string.adblock_blocked_n, picked.size), Toast.LENGTH_SHORT).show()
                    }
                }
                .setNegativeButton(R.string.menu_close, null)
        )
    }

    /** Sites blocked from this menu on this device: tick to unblock. */
    private fun showDeviceBlockedSites() {
        if (isFinishing || isDestroyed) return
        val hosts = adBlocker.deviceBlockedSites()
        if (hosts.isEmpty()) {
            Toast.makeText(this, R.string.adblock_device_empty, Toast.LENGTH_LONG).show()
            return
        }
        val checked = BooleanArray(hosts.size)
        showAdDialog(
            AlertDialog.Builder(this, R.style.Theme_Marquee_Dialog)
                .setTitle(R.string.adblock_device_title)
                .setMultiChoiceItems(hosts.toTypedArray(), checked) { _, which, isChecked -> checked[which] = isChecked }
                .setPositiveButton(R.string.adblock_unblock_ticked) { _, _ ->
                    val picked = hosts.filterIndexed { i, _ -> checked[i] }
                    if (picked.isNotEmpty()) adBlocker.unblockOnThisDevice(picked)
                }
                .setNegativeButton(R.string.menu_close, null)
        )
    }

    override fun onResume() {
        super.onResume()
        volumeControlStream = AudioManager.STREAM_MUSIC
        webView.onResume()
        applyOrientationForState()
        applySystemUiMode()
        updatePhoneControlsVisibility()

        val pending = updatePrefs.getPendingInstall()
        if (pending != null &&
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            packageManager.canRequestPackageInstalls()
        ) {
            val apkFile = File(pending.apkPath)
            updatePrefs.clearPendingInstall()
            updateExecutor.execute {
                val ready = apkInstaller.isApkReadyAndTrusted(apkFile)
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    if (ready) {
                        launchUpdateInstaller(apkFile, pending.versionName, pending.versionCode)
                    }
                }
            }
        }
    }

    override fun onPause() {
        webView.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(splashFallbackRunnable)
        mainHandler.removeCallbacks(pointerLoopRunnable)
        activeDownloadCancelFlag?.set(true)
        updatePromptDialog?.dismiss()
        downloadDialog?.dismiss()
        quickMenuDialog?.dismiss()
        updateExecutor.shutdownNow()
        adBlocker.shutdown()
        customViewCallback?.onCustomViewHidden()
        webView.stopLoading()
        webView.destroy()
        super.onDestroy()
    }

    companion object {
        private const val SPLASH_FALLBACK_TIMEOUT_MS = 6000L
    }
}
