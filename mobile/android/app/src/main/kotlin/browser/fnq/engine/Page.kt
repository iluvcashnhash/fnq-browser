package browser.fnq.engine

import android.graphics.Bitmap
import android.graphics.RectF
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import browser.fnq.logic.Address
import browser.fnq.logic.Blocked
import browser.fnq.logic.Site
import browser.fnq.logic.Source
import browser.fnq.logic.Space
import org.mozilla.geckoview.AllowOrDeny
import org.mozilla.geckoview.ContentBlocking
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoSession.ContentDelegate
import org.mozilla.geckoview.GeckoSession.HistoryDelegate
import org.mozilla.geckoview.GeckoSession.NavigationDelegate
import org.mozilla.geckoview.GeckoSession.PermissionDelegate
import org.mozilla.geckoview.GeckoSession.ProgressDelegate
import org.mozilla.geckoview.GeckoSession.SelectionActionDelegate
import org.mozilla.geckoview.GeckoSessionSettings
import org.mozilla.geckoview.SlowScriptResponse
import org.mozilla.geckoview.WebExtension
import org.mozilla.geckoview.WebRequestError
import org.mozilla.geckoview.WebResponse

/** What a page needs from the app around it. */
interface Host {
    fun changed(page: Page)
    /** A page that has come up, not a part of one. */
    fun visited(page: Page, url: String)
    fun named(page: Page)
    fun knows(urls: List<String>, answer: (BooleanArray) -> Unit)
    /** A new tab next to this one. The engine opens it. */
    fun openBeside(page: Page): Page?
    fun closeAsked(page: Page)
    fun died(page: Page)
    fun download(page: Page, response: WebResponse)
    fun otherApp(url: String)
    fun ask(prompt: Ask)
}

enum class Fault { OFFLINE, NOT_FOUND, REFUSED, UNSAFE, OTHER }
data class Selected(val text: String, val at: RectF, val editable: Boolean, private val from: SelectionActionDelegate.Selection) {
    fun can(action: String) = from.isActionAvailable(action)
    fun run(action: String) { from.execute(action) }
    fun hide() = from.hide()
}
data class Held(val link: String?, val text: String?, val picture: String?)

/** One live page. A tab without one is asleep: its [state] is enough to wake it up. */
class Page(val tab: String, val space: Space, private val engine: Engine, private val host: Host, val own: Boolean = false) :
    ContentDelegate, ProgressDelegate, NavigationDelegate, HistoryDelegate, ContentBlocking.Delegate, SelectionActionDelegate, PermissionDelegate {

    val session = GeckoSession(GeckoSessionSettings.Builder()
        .usePrivateMode(space.private)
        .contextId(if (own) "fnq-pages" else space.context)
        .useTrackingProtection(true)
        .suspendMediaWhenInactive(false)
        .build())

    var url by mutableStateOf(""); private set
    var title by mutableStateOf(""); private set
    /** From 0 to 100, or null when nothing loads. */
    var progress by mutableStateOf<Int?>(null); private set
    var canGoBack by mutableStateOf(false); private set
    var canGoForward by mutableStateOf(false); private set
    /** Null as long as nobody knows. */
    var secure by mutableStateOf<Boolean?>(null); private set
    var blocked by mutableStateOf(Blocked()); private set
    var fault by mutableStateOf<Fault?>(null); private set
    var selected by mutableStateOf<Selected?>(null)
    var held by mutableStateOf<Held?>(null)
    var fullScreen by mutableStateOf(false); private set
    var desktop by mutableStateOf(false); private set
    var picture by mutableStateOf<Bitmap?>(null)
    var drawn by mutableIntStateOf(0); private set
    var state: String? = null; private set
    var blockerPopup: WebExtension.Action? = null; private set
    private var failed = false

    init {
        session.contentDelegate = this
        session.progressDelegate = this
        session.navigationDelegate = this
        session.contentBlockingDelegate = this
        // On fnq's own page the engine shows its usual menu for copying and pasting.
        if (!own) session.selectionActionDelegate = this
        session.permissionDelegate = this
        session.promptDelegate = Prompts(host::ask)
        if (!own) session.historyDelegate = this
    }

    /** The engine opens those sessions itself that a site has asked for. */
    fun open(to: String? = null, from: String? = null) {
        if (own) engine.openDoor(session)
        session.open(engine.runtime)
        to?.let { url = it; if (!own) progress = 0 }
        engine.whenReady {
            listenToBlocker()
            val back = from?.let { GeckoSession.SessionState.fromString(it) }
            if (back != null && back.isNotEmpty()) session.restoreState(back) else if (to != null) load(to)
        }
    }
    fun listenToBlocker() {
        val blocker = engine.blocker ?: return
        session.webExtensionController.setActionDelegate(blocker, object : WebExtension.ActionDelegate {
            override fun onBrowserAction(extension: WebExtension, from: GeckoSession?, action: WebExtension.Action) { blockerPopup = action; blocked = blocked.badge(action.badgeText) }
        })
    }
    fun load(to: String) { fault = null; selected = null; session.load(GeckoSession.Loader().uri(to)) }
    fun reload() { fault = null; session.reload() }
    fun desktop(on: Boolean) {
        desktop = on
        session.settings.userAgentMode = if (on) GeckoSessionSettings.USER_AGENT_MODE_DESKTOP else GeckoSessionSettings.USER_AGENT_MODE_MOBILE
        session.settings.viewportMode = if (on) GeckoSessionSettings.VIEWPORT_MODE_DESKTOP else GeckoSessionSettings.VIEWPORT_MODE_MOBILE
        reload()
    }
    fun show(on: Boolean) { if (session.isOpen) { session.setActive(on); session.setFocused(on); engine.runtime.webExtensionController.setTabActive(session, on) } }
    fun close() { if (session.isOpen) session.close() }
    val site get() = Site(title.ifBlank { Address.shown(url) }, url)
    fun source(quote: String) = if (Address.isWeb(url)) Source(url, site.title, quote) else null

    // What the engine tells

    override fun onTitleChange(session: GeckoSession, title: String?) {
        if (failed) return
        this.title = title.orEmpty()
        host.named(this)
        host.changed(this)
    }
    override fun onLocationChange(session: GeckoSession, url: String?, perms: List<PermissionDelegate.ContentPermission>, hasUserGesture: Boolean) {
        if (url == null || url == "about:blank" && this.url.isNotEmpty()) return
        if (Address.host(url) != Address.host(this.url)) { title = ""; secure = null }
        this.url = url
        host.changed(this)
    }
    override fun onCanGoBack(session: GeckoSession, can: Boolean) { canGoBack = can }
    override fun onCanGoForward(session: GeckoSession, can: Boolean) { canGoForward = can }
    override fun onPageStart(session: GeckoSession, url: String) {
        progress = 0; selected = null; held = null; failed = false
        blocked = Blocked(byBlocker = 0)
        if (!url.startsWith("data:")) fault = null
    }
    override fun onProgressChange(session: GeckoSession, now: Int) { if (progress != null) progress = now }
    override fun onPageStop(session: GeckoSession, success: Boolean) { progress = null; host.changed(this) }
    override fun onSecurityChange(session: GeckoSession, info: ProgressDelegate.SecurityInformation) { secure = info.isSecure }
    override fun onSessionStateChange(session: GeckoSession, now: GeckoSession.SessionState) { if (!space.private) { state = now.toString(); host.changed(this) } }
    override fun onFirstContentfulPaint(session: GeckoSession) { drawn++ }
    override fun onFullScreen(session: GeckoSession, on: Boolean) { fullScreen = on }
    override fun onContextMenu(session: GeckoSession, x: Int, y: Int, on: ContentDelegate.ContextElement) {
        val link = Address.fromOutside(on.linkUri)
        val picture = if (on.type == ContentDelegate.ContextElement.TYPE_IMAGE) Address.fromOutside(on.srcUri) else null
        if (link != null || picture != null) held = Held(link, on.linkText?.trim()?.ifEmpty { null } ?: on.title ?: on.altText, picture)
    }
    override fun onExternalResponse(session: GeckoSession, response: WebResponse) = host.download(this, response)
    override fun onCloseRequest(session: GeckoSession) = host.closeAsked(this)
    override fun onCrash(session: GeckoSession) = host.died(this)
    override fun onKill(session: GeckoSession) = host.died(this)
    override fun onSlowScript(session: GeckoSession, file: String): GeckoResult<SlowScriptResponse> = GeckoResult.fromValue(SlowScriptResponse.STOP)

    override fun onLoadRequest(session: GeckoSession, request: NavigationDelegate.LoadRequest): GeckoResult<AllowOrDeny> {
        val to = request.uri
        val scheme = to.substringBefore(':').lowercase()
        return when {
            // fnq's own pages are for fnq, and in their tab nothing else opens.
            own -> if (engine.isOwn(to)) GeckoResult.allow() else GeckoResult.deny()
            engine.isOwn(to) -> GeckoResult.deny()
            scheme in OTHER_APPS -> { if (request.hasUserGesture || request.isDirectNavigation) host.otherApp(to); GeckoResult.deny() }
            scheme in setOf("http", "https", "about", "data", "blob", "javascript", "moz-extension", "view-source", "resource") -> GeckoResult.allow()
            else -> GeckoResult.deny()
        }
    }
    override fun onNewSession(session: GeckoSession, uri: String): GeckoResult<GeckoSession>? = if (own) null else host.openBeside(this)?.let { GeckoResult.fromValue(it.session) }
    override fun onLoadError(session: GeckoSession, uri: String?, error: WebRequestError): GeckoResult<String> {
        failed = true
        uri?.let { url = it }
        fault = when (error.code) {
            WebRequestError.ERROR_OFFLINE -> Fault.OFFLINE
            WebRequestError.ERROR_UNKNOWN_HOST, WebRequestError.ERROR_MALFORMED_URI -> Fault.NOT_FOUND
            WebRequestError.ERROR_CONNECTION_REFUSED, WebRequestError.ERROR_NET_TIMEOUT, WebRequestError.ERROR_NET_RESET, WebRequestError.ERROR_NET_INTERRUPT,
            WebRequestError.ERROR_PROXY_CONNECTION_REFUSED, WebRequestError.ERROR_UNKNOWN_PROXY_HOST -> Fault.REFUSED
            else -> if (error.category == WebRequestError.ERROR_CATEGORY_SECURITY) Fault.UNSAFE else Fault.OTHER
        }
        return GeckoResult.fromValue("data:text/html,%3Cbody%20bgcolor=%22%230d1021%22%3E")
    }

    override fun onVisited(session: GeckoSession, url: String, last: String?, flags: Int): GeckoResult<Boolean>? {
        val wanted = flags and HistoryDelegate.VISIT_TOP_LEVEL != 0
        val passing = flags and (HistoryDelegate.VISIT_REDIRECT_SOURCE or HistoryDelegate.VISIT_REDIRECT_SOURCE_PERMANENT or HistoryDelegate.VISIT_UNRECOVERABLE_ERROR) != 0
        if (space.private || !wanted || passing) return GeckoResult.fromValue(false)
        host.visited(this, url)
        return GeckoResult.fromValue(true)
    }
    /** Links that were followed before look different. In private nothing is told about the past. */
    override fun getVisited(session: GeckoSession, urls: Array<String>): GeckoResult<BooleanArray>? {
        if (space.private) return GeckoResult.fromValue(BooleanArray(urls.size))
        return GeckoResult<BooleanArray>().also { answer -> host.knows(urls.toList(), answer::complete) }
    }

    override fun onContentBlocked(session: GeckoSession, event: ContentBlocking.BlockEvent) {
        if (event.isBlocking && event.antiTrackingCategory != ContentBlocking.AntiTracking.NONE) blocked = blocked.engine(event.uri)
    }

    override fun onShowActionRequest(session: GeckoSession, selection: SelectionActionDelegate.Selection) {
        val editable = selection.flags and SelectionActionDelegate.FLAG_IS_EDITABLE != 0
        val secret = selection.flags and SelectionActionDelegate.FLAG_IS_PASSWORD != 0
        selected = selection.screenRect?.let { Selected(if (secret) "" else selection.text, it, editable, selection) }
    }
    override fun onHideAction(session: GeckoSession, reason: Int) { selected = null }

    // What a site may do. It is asked for each time, and only what a person can judge.

    override fun onContentPermissionRequest(session: GeckoSession, asked: PermissionDelegate.ContentPermission): GeckoResult<Int> {
        val what = when (asked.permission) {
            PermissionDelegate.PERMISSION_GEOLOCATION -> May.PLACE
            PermissionDelegate.PERMISSION_LOCAL_NETWORK_ACCESS, PermissionDelegate.PERMISSION_LOCAL_DEVICE_ACCESS -> May.NETWORK
            PermissionDelegate.PERMISSION_AUTOPLAY_INAUDIBLE, PermissionDelegate.PERMISSION_MEDIA_KEY_SYSTEM_ACCESS -> return GeckoResult.fromValue(PermissionDelegate.ContentPermission.VALUE_ALLOW)
            else -> return GeckoResult.fromValue(PermissionDelegate.ContentPermission.VALUE_DENY)
        }
        val answer = GeckoResult<Int>()
        host.ask(Ask.Permission(what, Address.shown(asked.uri)) { yes ->
            answer.complete(if (yes) PermissionDelegate.ContentPermission.VALUE_ALLOW else PermissionDelegate.ContentPermission.VALUE_DENY)
        })
        return answer
    }
    override fun onMediaPermissionRequest(session: GeckoSession, uri: String, video: Array<PermissionDelegate.MediaSource>?, audio: Array<PermissionDelegate.MediaSource>?, answer: PermissionDelegate.MediaCallback) {
        val camera = video?.firstOrNull { it.source == PermissionDelegate.MediaSource.SOURCE_CAMERA }
        val sound = audio?.firstOrNull { it.source == PermissionDelegate.MediaSource.SOURCE_MICROPHONE }
        if (camera == null && sound == null) return answer.reject()
        host.ask(Ask.Permission(if (camera == null) May.MICROPHONE else if (sound == null) May.CAMERA else May.BOTH, Address.shown(uri)) { yes -> if (yes) answer.grant(camera, sound) else answer.reject() })
    }
    override fun onAndroidPermissionsRequest(session: GeckoSession, permissions: Array<String>?, answer: PermissionDelegate.Callback) =
        host.ask(Ask.System(permissions.orEmpty().toList()) { yes -> if (yes) answer.grant() else answer.reject() })

    private companion object { val OTHER_APPS = setOf("mailto", "tel", "sms", "geo") }
}
