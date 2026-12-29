package dev.taskdesk.mobile

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonPrimitive

/**
 * The live view as video (WebRTC), like ios/Dreamshift/LiveVideo.swift: the server browser's Chrome captures the viewed
 * tab and sends it (server/livevideo.ts); a small WebView is the receiving end (it has WebRTC built in, decoded in
 * hardware). Offer, answer and ICE candidates go over the live view's WebSocket ({t:"rtc"}). Touches never reach this
 * view (the stage's gestures stay native); it loads nothing from the network: its page is web/livevideo.html from the
 * app's assets (the iPhone's too, with the web's reconnect rule), every other request refused.
 */
@SuppressLint("SetJavaScriptEnabled")
class LiveVideo(context: Context) {
    val view: WebView = WebView(context)
    /** A message for the server ({sdp} or {candidate}); the caller adds "t": "rtc". */
    var toServer: ((JsonObject) -> Unit)? = null
    /** The video plays (true) or stopped (false). */
    var onPlaying: ((Boolean) -> Unit)? = null
    private var ready = false
    private val pending = mutableListOf<String>()
    private var onReady: (() -> Unit)? = null
    private val main = Handler(Looper.getMainLooper())

    init {
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)
        view.setBackgroundColor(Color.TRANSPARENT)
        view.isFocusable = false
        view.isClickable = false
        view.isVerticalScrollBarEnabled = false
        view.isHorizontalScrollBarEnabled = false
        view.setOnTouchListener { _, _ -> false }
        with(view.settings) {
            javaScriptEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            domStorageEnabled = false
            setGeolocationEnabled(false)
        }
        view.webViewClient = object : WebViewClient() {
            // Only our own page (a made-up https origin: WebRTC needs a secure one); every other request is refused.
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse =
                if (r.isForMainFrame && r.url.host == HOST) WebResourceResponse("text/html", "utf-8", 200, "OK", mapOf("Cache-Control" to "no-store"), context.assets.open("livevideo.html")) // i18n-ignore
                else WebResourceResponse("text/plain", "utf-8", 404, "Not here", emptyMap(), "".byteInputStream()) // i18n-ignore
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest) = true
        }
        view.addJavascriptInterface(Bridge(), "tdrtc")
    }

    private inner class Bridge {
        @JavascriptInterface fun post(text: String) {
            val m = Live.obj(text) ?: return
            main.post { handle(m) }
        }
    }

    private fun handle(m: JsonObject) {
        when {
            m["ready"]?.jsonPrimitive?.booleanOrNull == true -> {
                if (ready) return
                ready = true
                onReady?.invoke()
                pending.forEach(::signal); pending.clear()
            }
            // The connection dropped and the page made a new one: ask the server for its offer again.
            m["restart"] != null -> if (ready) onReady?.invoke()
            m["playing"] != null -> onPlaying?.invoke(m["playing"]?.jsonPrimitive?.booleanOrNull == true)
            m["sdp"] != null || m["candidate"] != null -> toServer?.invoke(m)
        }
    }

    /** A fresh peer connection (a new socket); `ready` runs once the page can take the server's offer, and again when the
     *  page starts over after a drop. */
    fun restart(ready: () -> Unit) {
        this.ready = false
        pending.clear()
        onReady = ready
        onPlaying?.invoke(false)
        // A secure origin (WebRTC needs one); nothing is loaded from it.
        view.loadUrl("https://$HOST/?" + System.nanoTime())
    }

    fun stop() {
        ready = false
        pending.clear()
        onReady = null
        view.loadUrl("about:blank")
    }

    /** The server's offer or ICE candidate (the whole {t:"rtc", …} message as JSON). */
    fun signal(json: String) {
        if (!ready) { pending += json; return }
        view.evaluateJavascript("onSignal($json)", null)
    }

    fun destroy() { stop(); view.destroy() }

    private companion object {
        const val HOST = "taskdesk.invalid"
    }
}
