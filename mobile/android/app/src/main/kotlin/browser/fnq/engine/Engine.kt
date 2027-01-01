package browser.fnq.engine

import android.app.Application
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import browser.fnq.logic.Asker
import browser.fnq.logic.Core
import browser.fnq.logic.CoreError
import browser.fnq.logic.Door
import browser.fnq.logic.Parts
import java.io.File
import java.util.concurrent.Executor
import org.json.JSONException
import org.json.JSONObject
import org.mozilla.geckoview.ContentBlocking
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoRuntime
import org.mozilla.geckoview.GeckoRuntimeSettings
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.WebExtension

/** For tests: other settings of the engine, another way of keeping sites apart, and another clock for the exchange. */
data class Trial(val prefs: Map<String, Any> = emptyMap(), val isolation: Int = GeckoRuntimeSettings.STRATEGY_ISOLATE_HIGH_VALUE, val console: Boolean = false, val clock: () -> Long = System::currentTimeMillis)

/** The engine of Firefox, with uBlock Origin and fnq's own pages inside it. There is one for the whole app. */
class Engine(app: Application, private val work: Executor, trial: Trial = Trial()) {
    val runtime: GeckoRuntime
    /** Null until uBlock Origin has started, and for good if it cannot. */
    var blocker by mutableStateOf<WebExtension?>(null)
        private set
    var blockerFailed by mutableStateOf(false)
        private set
    private var pages: WebExtension? = null
    private var pagesFailed = false
    private val waiting = mutableListOf<() -> Unit>()
    private val waitingForPages = mutableListOf<(String?) -> Unit>()
    /** Asks fnq's core for one of its own pages. Set when the core is open. */
    var core: Core? = null
    /** What a page of fnq asks from the app and not from the core. */
    var onPageAsks: (GeckoSession?, JSONObject) -> Unit = { _, _ -> }
    /** A file of a board, put together in the folder for passing things: name, type, file. */
    var onPageFile: (GeckoSession?, String, String, File) -> Unit = { _, _, _, file -> file.delete() }
    /** A page has changed something that the app's own screens show as well. */
    var onPageChanged: () -> Unit = {}
    private val parts = Parts(File(app.cacheDir, "board").apply { deleteRecursively() })
    /** uBlock Origin opens its settings in a tab. */
    var onBlockerTab: (String?) -> GeckoSession? = { null }

    init {
        val config = File(app.noBackupFilesDir, "engine.yaml").apply { writeText(Quiet.file(trial.prefs)) }
        val apart = ContentBlocking.CookieBehavior.ACCEPT_FIRST_PARTY_AND_ISOLATE_OTHERS
        val blocking = ContentBlocking.Settings.Builder()
            .enhancedTrackingProtectionLevel(ContentBlocking.EtpLevel.STRICT)
            .antiTracking(ContentBlocking.AntiTracking.STRICT)
            .strictSocialTrackingProtection(true)
            .emailTrackerBlockingPrivateMode(true)
            .cookieBehavior(apart).cookieBehaviorPrivateMode(apart).cookiePurging(true)
            .bounceTrackingProtectionMode(ContentBlocking.BounceTrackingProtectionMode.BOUNCE_TRACKING_PROTECTION_MODE_ENABLED)
            .queryParameterStrippingEnabled(true).queryParameterStrippingPrivateBrowsingEnabled(true).queryParameterStrippingStripList(*Quiet.marks)
            .safeBrowsing(ContentBlocking.SafeBrowsing.NONE)
            .build()
        runtime = GeckoRuntime.create(app, GeckoRuntimeSettings.Builder()
            .configFilePath(config.path)
            .contentBlocking(blocking)
            .fissionEnabled(true)
            .extensionsProcessEnabled(true)
            .extensionsWebAPIEnabled(false)
            .aboutConfigEnabled(false)
            .remoteDebuggingEnabled(false)
            .globalPrivacyControlEnabled(true)
            .setLnaEnabled(true).setLnaBlocking(true).setLnaBlockTrackers(true)
            .loginAutofillEnabled(false)
            .translationsOfferPopup(false)
            .automaticFontSizeAdjustment(true)
            .preferredColorScheme(GeckoRuntimeSettings.COLOR_SCHEME_SYSTEM)
            .locales(Array(app.resources.configuration.locales.size()) { app.resources.configuration.locales[it].toLanguageTag() })
            .consoleOutput(trial.console)
            .build())
        runtime.settings.setWebContentIsolationStrategy(trial.isolation)
        install()
    }

    private fun install() {
        val extensions = runtime.webExtensionController
        extensions.ensureBuiltIn("resource://android/assets/ublock/", BLOCKER)
            .then { extensions.setAllowedInPrivateBrowsing(it!!, true) }
            .accept({ got ->
                got!!.setTabDelegate(object : WebExtension.TabDelegate {
                    override fun onNewTab(source: WebExtension, details: WebExtension.CreateTabDetails): GeckoResult<GeckoSession>? = onBlockerTab(details.url)?.let { GeckoResult.fromValue(it) }
                })
                blocker = got
                go()
            }, { blockerFailed = true; go() })
        extensions.ensureBuiltIn("resource://android/assets/pages/", PAGES).accept({ got ->
            pages = got
            tellPages()
        }, { pagesFailed = true; tellPages() })
    }
    private fun go() { waiting.toList().also { waiting.clear() }.forEach { it() } }
    private fun tellPages() { waitingForPages.toList().also { waitingForPages.clear() }.forEach { it(pages?.metaData?.baseUrl) } }

    /** No page is loaded before the blocker is there, or has failed for good, which the shield then says. */
    fun whenReady(what: () -> Unit) { if (blocker != null || blockerFailed) what() else waiting += what }
    /** Gives the address of fnq's own pages, or null if they cannot be opened. */
    fun withPages(what: (String?) -> Unit) { if (pages != null || pagesFailed) what(pages?.metaData?.baseUrl) else waitingForPages += what }
    /** Messages of a page in a tab come to that tab alone. So the door is only in the tabs of fnq's own pages, and in the tab of a site there is none. */
    fun openDoor(session: GeckoSession) { pages?.let { session.webExtensionController.setMessageDelegate(it, Bridge(it), "fnq") } }
    fun isOwn(url: String) = pages?.metaData?.baseUrl?.let(url::startsWith) == true

    private val screen = Handler(Looper.getMainLooper())
    private val ports = mutableSetOf<WebExtension.Port>()
    /** Tells fnq's open pages that something has changed. */
    fun tellAll(event: JSONObject) = ports.toList().forEach { it.postMessage(event) }

    /** The door for fnq's own pages. Whoever asks is judged by what the engine knows about them, never by what they say. */
    private inner class Bridge(private val own: WebExtension) : WebExtension.MessageDelegate {
        private fun asker(sender: WebExtension.MessageSender) =
            Asker(sender.webExtension.id, sender.environmentType != WebExtension.MessageSender.ENV_TYPE_EXTENSION, sender.isTopLevel, sender.url)
        private fun door(core: Core) = Door(core, own.id, own.metaData.baseUrl)

        override fun onMessage(name: String, message: Any, sender: WebExtension.MessageSender): GeckoResult<Any>? {
            val now = core ?: return null
            val door = door(now)
            if (!door.lets(asker(sender))) return null
            // Both ways go as text: the engine passes on no JSON in an answer, and no lists of lists in a question.
            val text = message as? String ?: return null
            val request = try { JSONObject(text) } catch (_: JSONException) { return null }
            val op = request.optString("op")
            if (op == "phone_open" || op == "phone_copy") { onPageAsks(sender.session, request); return GeckoResult.fromValue(FINE) }
            val answer = GeckoResult<Any>()
            work.execute {
                val said = when {
                    op == "phone_part" -> part(sender.session, request).toString()
                    op.startsWith("phone_") -> error("invalid", "the app does not know this").toString()
                    else -> door.ask(asker(sender), text)
                }
                if (said != null && Door.changes(op) && !op.startsWith("phone_") && JSONObject(said).has("ok")) screen.post { onPageChanged() }
                answer.complete(said)
            }
            return answer
        }
        private fun error(code: String, message: String) = JSONObject().put("error", JSONObject().put("code", code).put("message", message))
        private fun part(from: GeckoSession?, what: JSONObject): JSONObject = try {
            parts.add(what.optString("id"), what.optString("data"), what.optBoolean("last"))?.let { file -> screen.post { onPageFile(from, what.optString("name"), what.optString("type"), file) } }
            JSONObject(FINE)
        } catch (e: CoreError) { error(e.code, e.message.orEmpty()) } catch (e: java.io.IOException) { error("storage", e.message.orEmpty()) }
        override fun onConnect(port: WebExtension.Port) {
            if (core?.let(::door)?.lets(asker(port.sender)) != true) return port.disconnect()
            ports += port
            port.setDelegate(object : WebExtension.PortDelegate { override fun onDisconnect(port: WebExtension.Port) { ports -= port } })
        }
    }

    companion object { const val BLOCKER = "uBlock0@raymondhill.net"; const val PAGES = "pages@fnq.browser"; private const val FINE = """{"ok":null}""" }
}
