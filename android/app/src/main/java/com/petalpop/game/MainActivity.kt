package com.petalpop.game

import android.annotation.SuppressLint
import android.app.Activity
import android.os.Bundle
import android.view.WindowManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.ByteArrayInputStream

/**
 * Petal Pop's whole native layer: a single WebView.
 *
 * The game is bundled in `assets/` and served over a fake https origin
 * (`https://appassets.androidplatform.net/assets/…`) instead of `file://`,
 * because ES module scripts and localStorage are both blocked on file URLs.
 * Everything else — sound, haptics, the back button — is handled by the game
 * itself through `window.PetalPop`.
 */
class MainActivity : Activity() {

    private lateinit var web: WebView

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        web = WebView(this)
        web.setBackgroundColor(0xFFFDF7EF.toInt())
        setContentView(web)

        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true          // petalpop.v1 save file
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            builtInZoomControls = false
            displayZoomControls = false
        }

        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                request.url.host != HOST       // never navigate away from the game

            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest,
            ): WebResourceResponse? = serve(request)
        }

        if (savedInstanceState != null) web.restoreState(savedInstanceState)
        else web.loadUrl("https://$HOST/assets/index.html")
    }

    /** Reads one file out of the APK's assets and hands it to WebView. */
    private fun serve(request: WebResourceRequest): WebResourceResponse? {
        val url = request.url
        if (url.host != HOST) return null

        var path = url.path.orEmpty()
        if (path.isEmpty() || path == "/") path = "/index.html"
        if (!path.startsWith(ASSET_PREFIX)) return null

        val rel = path.removePrefix(ASSET_PREFIX)
        return try {
            val mime = mimeOf(rel)
            val charset = if (mime.startsWith("text/") || mime.endsWith("javascript") || mime == "application/json") "UTF-8" else null
            WebResourceResponse(mime, charset, assets.open(rel))
        } catch (e: Exception) {
            WebResourceResponse(
                "text/plain", "UTF-8", 404, "Not Found", emptyMap(),
                ByteArrayInputStream(ByteArray(0)),
            )
        }
    }

    private fun mimeOf(name: String): String = when (name.substringAfterLast('.', "")) {
        "html", "htm" -> "text/html"
        "js", "mjs" -> "text/javascript"
        "css" -> "text/css"
        "json" -> "application/json"
        "png" -> "image/png"
        "jpg", "jpeg" -> "image/jpeg"
        "svg" -> "image/svg+xml"
        "ico" -> "image/x-icon"
        "webp" -> "image/webp"
        "txt", "md" -> "text/plain"
        else -> "application/octet-stream"
    }

    /** Hardware back: let the game close its own screens first, then leave. */
    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        web.evaluateJavascript("(window.PetalPop && window.PetalPop.back()) ? '1' : '0'") { result ->
            if (result != "'1'") finish()
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        web.saveState(outState)
        super.onSaveInstanceState(outState)
    }

    override fun onPause() {
        web.onPause()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        web.onResume()
    }

    override fun onDestroy() {
        web.destroy()
        super.onDestroy()
    }

    companion object {
        private const val HOST = "appassets.androidplatform.net"
        private const val ASSET_PREFIX = "/assets/"
    }
}
