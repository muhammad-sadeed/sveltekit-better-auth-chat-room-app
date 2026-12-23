package com.muhammadsadeed.p2pchat

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Outline
import android.graphics.PixelFormat
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.view.WindowInsets
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.net.toUri
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/**
 * Messenger-style chat head: a draggable bubble over other apps that expands into a panel
 * hosting the room page in a WebView. The WebView stays alive while collapsed so the
 * WebRTC connection keeps running. One bubble at a time; a new link swaps the room.
 */
class BubbleService : Service() {
    private lateinit var wm: WindowManager

    private var bubbleWindow: LinearLayout? = null
    private lateinit var closeButton: ImageView
    private lateinit var bubbleIcon: ImageView
    private lateinit var bubbleParams: WindowManager.LayoutParams

    private lateinit var panel: PanelLayout
    private lateinit var panelParams: WindowManager.LayoutParams
    private lateinit var webView: WebView
    private lateinit var message: TextView

    private lateinit var dismissTarget: FrameLayout
    private lateinit var dismissCircle: FrameLayout
    private lateinit var dismissParams: WindowManager.LayoutParams

    private var expanded = false
    private var collapsedX = 0
    private var collapsedY = 0
    private var snapAnimator: ValueAnimator? = null
    private var room: String? = null
    private var panelFullHeight = 0
    private var panelBaseTop = -1

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        wm = getSystemService(WindowManager::class.java)
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL_ID, getString(R.string.bubble_channel_name), NotificationManager.IMPORTANCE_LOW),
        )
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_SHOW -> {
                val room = intent.getStringExtra(EXTRA_ROOM)
                val handoff = intent.getStringExtra(EXTRA_HANDOFF)
                // startForegroundService() requires startForeground() before anything else.
                startInForeground(room ?: "")
                if (room == null || handoff == null || !Settings.canDrawOverlays(this)) {
                    stopSelf()
                    return START_NOT_STICKY
                }
                this.room = room
                if (bubbleWindow == null) createWindows()
                loadHandoff(AppLinks.handoff(room, handoff))
                setExpanded(true)
            }
            ACTION_EXPAND -> if (bubbleWindow != null) setExpanded(true) else stopSelf()
            ACTION_CLOSE -> stopSelf()
            else -> if (bubbleWindow == null) stopSelf()
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        snapAnimator?.cancel()
        if (bubbleWindow != null) {
            removeWindow(dismissTarget)
            removeWindow(panel)
            removeWindow(bubbleWindow!!)
            webView.stopLoading()
            webView.destroy()
            bubbleWindow = null
        }
        super.onDestroy()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (bubbleWindow == null) return
        if (expanded) {
            setExpanded(true)
        } else {
            snapToEdge(animate = false)
        }
    }

    // region notification

    private fun startInForeground(room: String) {
        val notification = Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_bubble)
            .setContentTitle(getString(R.string.bubble_notification_title))
            .setContentText(getString(R.string.bubble_notification_text, room))
            .setOngoing(true)
            .setContentIntent(servicePendingIntent(ACTION_EXPAND, 1))
            .addAction(
                Notification.Action.Builder(
                    Icon.createWithResource(this, R.drawable.ic_close),
                    getString(R.string.bubble_close),
                    servicePendingIntent(ACTION_CLOSE, 2),
                ).build(),
            )
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun servicePendingIntent(action: String, requestCode: Int): PendingIntent =
        PendingIntent.getService(
            this,
            requestCode,
            Intent(this, BubbleService::class.java).setAction(action),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

    // endregion

    // region windows

    private fun overlayParams(width: Int, height: Int, flags: Int) = WindowManager.LayoutParams(
        width,
        height,
        WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
        flags or WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
        PixelFormat.TRANSLUCENT,
    ).apply { gravity = Gravity.TOP or Gravity.START }

    private fun createWindows() {
        // Panel first so the bubble window stacks above it.
        createPanel()
        createDismissTarget()
        createBubble()
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun createBubble() {
        closeButton = ImageView(this).apply {
            setImageResource(R.drawable.ic_close)
            setBackgroundResource(R.drawable.bubble_close_circle)
            setPadding(dp(6), dp(6), dp(6), dp(6))
            contentDescription = getString(R.string.bubble_close)
            visibility = View.GONE
            setOnClickListener { stopSelf() }
        }
        bubbleIcon = ImageView(this).apply {
            setImageResource(R.mipmap.ic_launcher_round)
            contentDescription = getString(R.string.bubble_content_description)
            elevation = dp(4).toFloat()
            setOnClickListener { setExpanded(!expanded) }
            setOnTouchListener(BubbleDragListener())
        }
        bubbleWindow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(BUBBLE_PAD), dp(BUBBLE_PAD), dp(BUBBLE_PAD), dp(BUBBLE_PAD))
            clipToPadding = false
            addView(closeButton, LinearLayout.LayoutParams(dp(CLOSE_SIZE), dp(CLOSE_SIZE)).apply { marginEnd = dp(CLOSE_GAP) })
            addView(bubbleIcon, LinearLayout.LayoutParams(dp(BUBBLE_SIZE), dp(BUBBLE_SIZE)))
        }
        bubbleParams = overlayParams(
            bubbleWindowWidth(),
            dp(BUBBLE_SIZE + 2 * BUBBLE_PAD),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
        )
        val area = screen()
        collapsedX = area.width - bubbleParams.width
        collapsedY = area.height / 3
        bubbleParams.x = collapsedX
        bubbleParams.y = collapsedY
        wm.addView(bubbleWindow, bubbleParams)
    }

    private fun createDismissTarget() {
        dismissCircle = FrameLayout(this).apply {
            setBackgroundResource(R.drawable.bubble_dismiss_circle)
            contentDescription = getString(R.string.bubble_dismiss_description)
            addView(
                ImageView(this@BubbleService).apply { setImageResource(R.drawable.ic_close) },
                FrameLayout.LayoutParams(dp(28), dp(28), Gravity.CENTER),
            )
        }
        // The window is larger than the circle so the "hovered" scale-up isn't clipped.
        dismissTarget = FrameLayout(this).apply {
            visibility = View.GONE
            addView(dismissCircle, FrameLayout.LayoutParams(dp(DISMISS_SIZE), dp(DISMISS_SIZE), Gravity.CENTER))
        }
        dismissParams = overlayParams(
            dp(DISMISS_SIZE + 24),
            dp(DISMISS_SIZE + 24),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
        )
        positionDismissTarget()
        wm.addView(dismissTarget, dismissParams)
    }

    private fun positionDismissTarget() {
        val area = screen()
        dismissParams.x = (area.width - dismissParams.width) / 2
        dismissParams.y = area.height - dismissParams.height - dp(20)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createPanel() {
        webView = WebView(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                setSupportMultipleWindows(false)
                javaScriptCanOpenWindowsAutomatically = false
            }
            webViewClient = PanelClient()
            webChromeClient = PanelChromeClient()
        }
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(webView, false)
        }
        message = TextView(this).apply {
            setBackgroundResource(R.drawable.bubble_message_background)
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            gravity = Gravity.CENTER
            setPadding(dp(20), dp(16), dp(20), dp(16))
            visibility = View.GONE
        }
        panel = PanelLayout(this).apply {
            visibility = View.GONE
            clipToOutline = true
            outlineProvider = object : ViewOutlineProvider() {
                override fun getOutline(view: View, outline: Outline) {
                    outline.setRoundRect(0, 0, view.width, view.height, dp(16).toFloat())
                }
            }
            addView(webView, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            addView(
                message,
                FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER)
                    .apply { setMargins(dp(16), 0, dp(16), 0) },
            )
            // Android 11+ pushes an overlay window up when the keyboard would cover it, which
            // slides the panel under the bubble. Shrink it instead (adjustResize-like).
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                setOnApplyWindowInsetsListener { v, insets ->
                    val imeVisible = insets.isVisible(WindowInsets.Type.ime())
                    v.post { fitAboveKeyboard(imeVisible) }
                    insets
                }
            }
        }
        panelParams = overlayParams(
            dp(PANEL_WIDTH),
            dp(PANEL_HEIGHT),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
        ).apply {
            @Suppress("DEPRECATION")
            softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
        }
        wm.addView(panel, panelParams)
    }

    private fun removeWindow(view: View) {
        try {
            wm.removeViewImmediate(view)
        } catch (_: IllegalArgumentException) {
            // already gone
        }
    }

    private fun bubbleWindowWidth(): Int =
        dp(BUBBLE_SIZE + 2 * BUBBLE_PAD) + if (expanded) dp(CLOSE_SIZE + CLOSE_GAP) else 0

    // endregion

    // region expand / collapse

    private fun setExpanded(expand: Boolean, restorePosition: Boolean = true) {
        val bubble = bubbleWindow ?: return
        snapAnimator?.cancel()
        val area = screen()
        if (expand) {
            if (!expanded) {
                collapsedX = bubbleParams.x
                collapsedY = bubbleParams.y
            }
            expanded = true
            closeButton.visibility = View.VISIBLE
            bubbleParams.width = bubbleWindowWidth()
            bubbleParams.x = area.width - bubbleParams.width
            bubbleParams.y = 0
            wm.updateViewLayout(bubble, bubbleParams)

            val margin = dp(8)
            val top = bubbleParams.height
            panelParams.width = min(dp(PANEL_WIDTH), area.width - 2 * margin)
            panelParams.height = max(dp(160), min(dp(PANEL_HEIGHT), area.height - top - margin))
            panelFullHeight = panelParams.height
            panelBaseTop = -1
            panelParams.x = area.width - panelParams.width - margin
            panelParams.y = top
            // Focusable while expanded so the keyboard can type into the WebView.
            panelParams.flags = WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED
            panel.visibility = View.VISIBLE
            wm.updateViewLayout(panel, panelParams)
        } else {
            expanded = false
            panel.visibility = View.GONE
            panelParams.flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED
            wm.updateViewLayout(panel, panelParams)

            closeButton.visibility = View.GONE
            bubbleParams.width = bubbleWindowWidth()
            if (restorePosition) {
                bubbleParams.x = collapsedX
                bubbleParams.y = collapsedY
            }
            wm.updateViewLayout(bubble, bubbleParams)
        }
    }

    /** Keeps the panel where it is and shortens it to end at the keyboard's top edge. */
    private fun fitAboveKeyboard(imeVisible: Boolean) {
        if (!expanded || bubbleWindow == null) return
        val loc = IntArray(2)
        panel.getLocationOnScreen(loc)
        val top = loc[1]
        if (!imeVisible) {
            panelBaseTop = top
            if (panelParams.height != panelFullHeight) {
                panelParams.height = panelFullHeight
                wm.updateViewLayout(panel, panelParams)
            }
            return
        }
        val shift = if (panelBaseTop >= 0) panelBaseTop - top else 0
        if (shift > 0) {
            // The system moved the window up by `shift` to clear the keyboard; give that back as height.
            panelParams.height = max(dp(120), panelParams.height - shift)
            wm.updateViewLayout(panel, panelParams)
        }
    }

    private fun snapToEdge(animate: Boolean = true) {
        val bubble = bubbleWindow ?: return
        val area = screen()
        val maxX = area.width - bubbleParams.width
        val targetX = if (bubbleParams.x + bubbleParams.width / 2 < area.width / 2) 0 else maxX
        bubbleParams.y = bubbleParams.y.coerceIn(0, max(0, area.height - bubbleParams.height))
        snapAnimator?.cancel()
        if (!animate) {
            bubbleParams.x = targetX
            wm.updateViewLayout(bubble, bubbleParams)
            return
        }
        snapAnimator = ValueAnimator.ofInt(bubbleParams.x, targetX).apply {
            duration = 180
            addUpdateListener {
                if (bubbleWindow == null) return@addUpdateListener
                bubbleParams.x = it.animatedValue as Int
                wm.updateViewLayout(bubble, bubbleParams)
            }
            start()
        }
    }

    private inner class BubbleDragListener : View.OnTouchListener {
        private val slop = ViewConfiguration.get(this@BubbleService).scaledTouchSlop
        private var downX = 0f
        private var downY = 0f
        private var startX = 0
        private var startY = 0
        private var dragging = false
        private var overDismiss = false

        override fun onTouch(v: View, e: MotionEvent): Boolean {
            val bubble = bubbleWindow ?: return false
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    snapAnimator?.cancel()
                    downX = e.rawX
                    downY = e.rawY
                    startX = bubbleParams.x
                    startY = bubbleParams.y
                    dragging = false
                    overDismiss = false
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = e.rawX - downX
                    val dy = e.rawY - downY
                    if (!dragging && hypot(dx, dy) > slop) {
                        dragging = true
                        if (expanded) {
                            setExpanded(false, restorePosition = false)
                            startX = bubbleParams.x
                            startY = bubbleParams.y
                            downX = e.rawX
                            downY = e.rawY
                        }
                        positionDismissTarget()
                        dismissTarget.visibility = View.VISIBLE
                        wm.updateViewLayout(dismissTarget, dismissParams)
                    }
                    if (dragging) {
                        val area = screen()
                        bubbleParams.x = (startX + (e.rawX - downX).toInt()).coerceIn(0, max(0, area.width - bubbleParams.width))
                        bubbleParams.y = (startY + (e.rawY - downY).toInt()).coerceIn(0, max(0, area.height - bubbleParams.height))
                        val targetCx = dismissParams.x + dismissParams.width / 2f
                        val targetCy = dismissParams.y + dismissParams.height / 2f
                        val cx = bubbleParams.x + bubbleParams.width / 2f
                        val cy = bubbleParams.y + bubbleParams.height / 2f
                        overDismiss = hypot(cx - targetCx, cy - targetCy) < dp(DISMISS_SIZE)
                        if (overDismiss) {
                            // Magnet onto the target.
                            bubbleParams.x = (targetCx - bubbleParams.width / 2f).toInt()
                            bubbleParams.y = (targetCy - bubbleParams.height / 2f).toInt()
                        }
                        val scale = if (overDismiss) 1.25f else 1f
                        dismissCircle.scaleX = scale
                        dismissCircle.scaleY = scale
                        wm.updateViewLayout(bubble, bubbleParams)
                    }
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (dragging) {
                        dismissTarget.visibility = View.GONE
                        wm.updateViewLayout(dismissTarget, dismissParams)
                        if (overDismiss) {
                            stopSelf()
                        } else {
                            snapToEdge()
                        }
                    } else if (e.actionMasked == MotionEvent.ACTION_UP) {
                        v.performClick()
                    }
                    dragging = false
                }
            }
            return true
        }
    }

    // endregion

    // region web view

    private fun loadHandoff(url: String) {
        message.visibility = View.GONE
        // Header only on this first request; the 303 to /room/... needs nothing.
        webView.loadUrl(url, AppLinks.HANDOFF_HEADERS)
    }

    private fun showMessage(text: Int) {
        message.setText(text)
        message.visibility = View.VISIBLE
    }

    private inner class PanelClient : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val uri = request.url
            if (AppLinks.isAppOrigin(uri)) return false
            val scheme = uri.scheme?.lowercase()
            if (scheme == "https" || scheme == "http") openExternal(uri)
            return true
        }

        override fun onPageFinished(view: WebView, url: String?) {
            // Persist the session cookie set by the handoff (lasts 30 days).
            CookieManager.getInstance().flush()
        }

        // HTTP errors arrive before onPageStarted, so keep the message on the failed handoff page
        // and clear it once the WebView moves on to anything else.
        override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
            if (url == null || url.toUri().path != AppLinks.HANDOFF_PATH) message.visibility = View.GONE
        }

        // Also fires for client-side (pushState) navigations, which skip onPageStarted.
        override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
            if (url == null || url.toUri().path != AppLinks.HANDOFF_PATH) message.visibility = View.GONE
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (request.isForMainFrame && request.url.path == AppLinks.HANDOFF_PATH && response.statusCode >= 400) {
                showMessage(R.string.bubble_signin_expired)
            }
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) showMessage(R.string.bubble_load_failed)
        }
    }

    private inner class PanelChromeClient : WebChromeClient() {
        // Data channels only: no camera, mic or other device access.
        override fun onPermissionRequest(request: PermissionRequest) = request.deny()

        // A service context can't host dialogs, so JS dialogs are answered without UI.
        override fun onJsAlert(view: WebView, url: String?, msg: String?, result: JsResult): Boolean {
            result.confirm()
            return true
        }

        override fun onJsConfirm(view: WebView, url: String?, msg: String?, result: JsResult): Boolean {
            result.cancel()
            return true
        }

        override fun onJsPrompt(view: WebView, url: String?, msg: String?, def: String?, result: JsPromptResult): Boolean {
            result.cancel()
            return true
        }
    }

    private fun openExternal(uri: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            if (expanded) setExpanded(false)
        } catch (_: ActivityNotFoundException) {
            // nothing can open it
        }
    }

    // endregion

    /** Panel root: Back collapses the bubble instead of going nowhere. */
    private inner class PanelLayout(context: Context) : FrameLayout(context) {
        override fun dispatchKeyEvent(event: KeyEvent): Boolean {
            if (event.keyCode == KeyEvent.KEYCODE_BACK && expanded) {
                if (event.action == KeyEvent.ACTION_UP) setExpanded(false)
                return true
            }
            return super.dispatchKeyEvent(event)
        }
    }

    private data class Area(val width: Int, val height: Int)

    /** Area overlay windows can be placed in (screen minus system bars). */
    private fun screen(): Area {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val metrics = wm.currentWindowMetrics
            val bars = metrics.windowInsets.getInsetsIgnoringVisibility(
                WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout(),
            )
            return Area(
                metrics.bounds.width() - bars.left - bars.right,
                metrics.bounds.height() - bars.top - bars.bottom,
            )
        }
        // Pre-11: displayMetrics already excludes the nav bar; allow for a ~24dp status bar.
        val dm = resources.displayMetrics
        return Area(dm.widthPixels, dm.heightPixels - dp(24))
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density + 0.5f).toInt()

    companion object {
        private const val CHANNEL_ID = "bubble"
        private const val NOTIFICATION_ID = 1
        private const val ACTION_SHOW = "com.muhammadsadeed.p2pchat.bubble.SHOW"
        private const val ACTION_EXPAND = "com.muhammadsadeed.p2pchat.bubble.EXPAND"
        private const val ACTION_CLOSE = "com.muhammadsadeed.p2pchat.bubble.CLOSE"
        private const val EXTRA_ROOM = "room"
        private const val EXTRA_HANDOFF = "handoff"

        private const val BUBBLE_SIZE = 56
        private const val BUBBLE_PAD = 6
        private const val CLOSE_SIZE = 32
        private const val CLOSE_GAP = 8
        private const val DISMISS_SIZE = 72
        private const val PANEL_WIDTH = 360
        private const val PANEL_HEIGHT = 520

        fun show(context: Context, link: AppLinks.BubbleLink) {
            context.startForegroundService(
                Intent(context, BubbleService::class.java)
                    .setAction(ACTION_SHOW)
                    .putExtra(EXTRA_ROOM, link.room)
                    .putExtra(EXTRA_HANDOFF, link.handoff),
            )
        }
    }
}
