package browser.fnq

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.LaunchedEffect
import browser.fnq.logic.Shared
import browser.fnq.ui.App
import browser.fnq.ui.FnqTheme

class MainActivity : ComponentActivity() {
    private val browser get() = (application as FnqApp).browser

    override fun onCreate(saved: Bundle?) {
        enableEdgeToEdge(SystemBarStyle.dark(0), SystemBarStyle.dark(0))
        super.onCreate(saved)
        browser.engine.runtime.attachTo(this)
        if (saved == null) take(intent)
        setContent {
            FnqTheme {
                App(browser) { moveTaskToBack(true) }
                // The camera shows the code of the computer, which is a secret.
                val secret = browser.tabs.space.private || browser.place == Place.Scan
                LaunchedEffect(secret) { hide(secret) }
            }
        }
    }
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); take(intent) }

    private fun take(intent: Intent) {
        when (intent.action) {
            Intent.ACTION_VIEW -> browser.fromOutside(intent.dataString)
            Intent.ACTION_WEB_SEARCH -> (Shared.of(null, intent.getStringExtra(android.app.SearchManager.QUERY)) as? Shared.Words)?.let { browser.whenOpen { browser.searchFor(it.text) } }
        }
    }
    /** Private pages and the code of a computer do not appear in the overview of apps. */
    private fun hide(on: Boolean) {
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(!on)
        else if (on) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE) else window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }
    override fun onStart() { super.onStart(); browser.opened() }
    override fun onStop() { super.onStop(); browser.keepNow() }
    override fun onConfigurationChanged(now: android.content.res.Configuration) { super.onConfigurationChanged(now); browser.engine.runtime.configurationChanged(now) }
}
