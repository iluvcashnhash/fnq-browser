package browser.fnq

import java.io.File
import browser.fnq.ui.copy
import browser.fnq.logic.FileName
import android.view.accessibility.AccessibilityManager
import android.webkit.MimeTypeMap
import android.app.Application
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import browser.fnq.data.KeyLost
import browser.fnq.data.Store
import browser.fnq.engine.Ask
import browser.fnq.engine.Download
import browser.fnq.engine.Downloads
import browser.fnq.engine.Engine
import browser.fnq.engine.Host
import browser.fnq.engine.Page
import browser.fnq.engine.Trial
import browser.fnq.logic.Address
import browser.fnq.logic.Boards
import browser.fnq.logic.Card
import browser.fnq.logic.CoreError
import browser.fnq.logic.Ended
import browser.fnq.logic.Entry
import browser.fnq.logic.Fnq
import browser.fnq.logic.Folder
import browser.fnq.logic.Go
import browser.fnq.logic.Link
import browser.fnq.logic.Meeting
import browser.fnq.logic.Site
import browser.fnq.logic.Source
import browser.fnq.logic.Space
import browser.fnq.logic.Tab
import browser.fnq.logic.Tabs
import browser.fnq.logic.Task
import browser.fnq.logic.Visit
import browser.fnq.logic.noteOf
import java.time.LocalDate
import java.util.UUID
import java.util.concurrent.Executors
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.WebResponse

/** Where the person is. What lies under it is where the way back leads. */
sealed interface Place {
    data object Home : Place
    data object Web : Place
    data object Tabs : Place
    data class InFolder(val id: String) : Place
    /** Null is the board that all share. */
    data class OnBoard(val id: String?, val asList: Boolean = false) : Place
    data object History : Place
    data object Downloads : Place
    data object Connect : Place
    /** The camera looks for the code of a computer. */
    data object Scan : Place
}

/** A line that goes away by itself. [code] is an error of the core, and [text] one of the app's own words. */
data class Notice(val text: Int = 0, val word: String = "", val code: String? = null, val action: Int = 0, val act: (() -> Unit)? = null, val number: Long = System.nanoTime())

/** Everything that the screens show and do. It lives as long as the app and is used on the main thread only. */
class Browser(private val app: Application, private val trial: Trial) : Host {
    private val scope = MainScope()
    /** The core, history and files, one after another and away from the screen. */
    private val work = Executors.newSingleThreadExecutor { Thread(it, "fnq core") }
    private val worker = work.asCoroutineDispatcher()
    val engine = Engine(app, work, trial)
    val downloads = Downloads(app, scope)

    var store by mutableStateOf<Store?>(null); private set
    /** The code of the error, if what fnq keeps cannot be opened. */
    var broken by mutableStateOf<String?>(null); private set
    var tabs by mutableStateOf(Tabs()); private set
    private val live = mutableStateMapOf<String, Page>()
    var folders by mutableStateOf(emptyList<Folder>()); private set
    var boards by mutableStateOf(Boards(emptyList(), emptyMap())); private set
    var marks by mutableStateOf(emptyList<Entry>()); private set
    var tasks by mutableStateOf(emptyList<Task>()); private set
    var cards by mutableStateOf(emptyList<Card>()); private set
    val places = mutableStateListOf<Place>(Place.Home)
    val place get() = places.last()
    val asks = mutableStateListOf<Ask>()
    var notice by mutableStateOf<Notice?>(null)
    /** fnq's own page with the canvas of a board. */
    var canvas by mutableStateOf<Page?>(null); private set
    /** The card that is being written. */
    var editing by mutableStateOf<Card?>(null)
    /** Set by the screen with the page, so that the overview of tabs has pictures. */
    var capture: (() -> GeckoResult<Bitmap>)? = null
    var finding by mutableStateOf(false)
    /** The computer, and what goes on with it. */
    var link by mutableStateOf(Link()); private set
    var meeting: Meeting? = null; private set
    /** What the computer will call this phone. The app reads nothing about the device for it. */
    var phoneName by mutableStateOf(NEUTRAL)

    private val waiting = mutableListOf<() -> Unit>()
    private var keeping: Job? = null
    private val visits = mutableMapOf<String, Visit>()

    fun start() {
        engine.onPageAsks = ::pageAsks
        engine.onPageFile = ::pageFile
        engine.onPageChanged = ::pageChanged
        engine.onBlockerTab = { url -> open(url ?: "", tabs.space, load = false).session }
        openStore()
    }
    fun openStore() {
        broken = null
        scope.launch {
            try {
                val (opened, kept, files) = withContext(worker) { val s = Store.open(app); Triple(s, s.tabs(), s.downloads.read()) }
                store = opened
                engine.core = opened.core
                tabs = kept
                downloads.remember(opened.downloads, files)
                meeting = meet(opened).also { it.look() }
                refresh()
            } catch (e: KeyLost) { broken = "decrypt" } catch (e: CoreError) { broken = e.code } catch (e: Exception) { broken = "storage" }
            waiting.toList().also { waiting.clear() }.forEach { it() }
        }
    }
    /** What another app hands over waits until the tabs of the last time are there. */
    fun whenOpen(what: () -> Unit) { if (store != null || broken != null) what() else waiting += what }

    // The core

    fun <T> ask(how: (Fnq) -> T, failed: () -> Unit = {}, then: (T) -> Unit = {}) {
        scope.launch {
            val fnq = store?.fnq
            if (fnq == null) { failed(); notice = Notice(code = "host_stopped"); return@launch }
            try { then(withContext(worker) { how(fnq) }) } catch (e: CoreError) { failed(); notice = Notice(code = e.code) }
        }
    }
    private class Everything(val folders: List<Folder>, val boards: Boards, val marks: List<Entry>, val tasks: List<Task>)
    fun refresh(then: () -> Unit = {}) {
        val home = app.getString(R.string.home_board)
        val list = app.getString(R.string.tasks)
        ask({ Everything(it.folders(), it.boards(), it.shelf(null), Task.now(it.home(home, list).body, LocalDate.now().toString())) }) { all ->
            folders = all.folders; boards = all.boards; marks = all.marks; tasks = all.tasks
            tabs = tabs.keepIn(all.folders.mapTo(HashSet()) { it.id })
            then()
        }
    }
    fun folder(id: String?) = folders.find { it.id == id }
    fun boardName(id: String?): String = folder(id)?.name ?: boards.boards.find { it.id == id }?.name ?: app.getString(R.string.shared_board)

    // The computer

    private val answers = app.getSharedPreferences("answers", Context.MODE_PRIVATE)
    /** Whether the line about connecting on the home page has been answered. */
    var connectAnswered by mutableStateOf(answers.getBoolean("connect", false)); private set
    fun answerConnect() { connectAnswered = true; answers.edit().putBoolean("connect", true).apply() }
    private fun meet(with: Store): Meeting {
        val screen = Handler(Looper.getMainLooper())
        val rest = object : Meeting.Rest { override var on get() = answers.getBoolean("rest", false); set(value) = answers.edit().putBoolean("rest", value).apply() }
        return Meeting(with.core, Executors.newSingleThreadExecutor { Thread(it, "fnq exchange") }, work, { screen.post(it) }, rest, trial.clock, { link = it }, ::exchanged)
    }
    fun pair(code: String) { meeting?.pair(code, phoneName.trim().ifEmpty { NEUTRAL }) }
    private fun exchanged(how: Ended) {
        // A broken exchange may have written its result too, so the screens look again after any end. What is being written stays in its field.
        cardsChanged()
        if (how is Ended.Done) answerConnect()
        if (place == Place.Connect || (how is Ended.Done && how.quiet)) return
        notice = Notice(when (how) { is Ended.Done -> R.string.exchange_done; is Ended.Undone -> R.string.exchange_undone; is Ended.Failed -> R.string.exchange_failed }, action = R.string.show, act = { go(Place.Connect) })
    }
    /** When the app is opened. A computer can only be in the network of a Wi-Fi or a cable, never in that of a mobile company. */
    fun opened() = whenOpen {
        val networks = app.getSystemService(ConnectivityManager::class.java)
        val now = networks.activeNetwork?.let(networks::getNetworkCapabilities)
        meeting?.byItself(now != null && (now.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || now.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)))
    }

    // Going around

    fun go(to: Place) {
        if (to == Place.Home) { places.clear(); places += Place.Home; refresh(); return }
        if (place == to) return
        places.remove(to)
        // Nobody can move about on a canvas by ear, so TalkBack gets the list first.
        places += if (to is Place.OnBoard && app.getSystemService(AccessibilityManager::class.java).isTouchExplorationEnabled) to.copy(asList = true) else to
        if (to is Place.OnBoard) openBoard(to.id)
    }
    /** False if there is nowhere to go back to, so the app itself steps aside. */
    fun back(): Boolean {
        if (place == Place.Web) {
            val page = page()
            if (page?.fullScreen == true) { page.session.exitFullScreen(); return true }
            if (finding) { stopFinding(); return true }
            if (page?.canGoBack == true) { page.session.goBack(); return true }
        }
        if (places.size == 1) return false
        places.removeAt(places.lastIndex)
        (place as? Place.OnBoard)?.let { openBoard(it.id) }
        if (place == Place.Web && tabs.current == null) return back()
        return true
    }

    // Tabs

    fun page(): Page? = tabs.current?.let { live[it.id] }
    fun pageOf(tab: String): Page? = live[tab]

    /** Opens what was typed. On a page it opens there, and from anywhere else in a new tab. */
    fun type(text: String) {
        if (text.isBlank()) return
        val to = Address.of(text).url
        val now = page()
        if (place == Place.Web && now != null) { now.load(to) } else { show(open(to, tabs.space).tab) }
    }
    fun open(url: String, space: Space, beside: String? = null, load: Boolean = true): Page {
        val tab = Tab(UUID.randomUUID().toString(), space, url)
        val page = Page(tab.id, space, engine, this)
        tabs = tabs.open(tab, beside)
        live[tab.id] = page
        if (load) page.open(url) else engine.whenReady(page::listenToBlocker)
        keep()
        return page
    }
    /** Many tabs at once: the first one opens, and the others wait until they are looked at. */
    fun openAsleep(sites: List<Site>, space: Space) {
        val fresh = sites.filter { Address.isWeb(it.url) }.map { Tab(UUID.randomUUID().toString(), space, it.url, it.title) }
        fresh.forEach { tabs = tabs.open(it) }
        fresh.firstOrNull()?.let { show(it.id) }
    }
    fun show(id: String) {
        val tab = tabs[id] ?: return
        tabs = tabs.select(id, System.currentTimeMillis())
        if (id !in live) wake(tab)
        else if (live.getValue(id).session.isOpen.not() && tab.url.isNotEmpty()) wake(tab)
        rest()
        go(Place.Web)
        keep()
    }
    private fun wake(tab: Tab) { live[tab.id] = Page(tab.id, tab.space, engine, this).also { it.open(tab.url.ifEmpty { null }, tab.state) } }
    /** Only a few pages stay alive. The others keep their state. Private ones exist nowhere else, so they stay. */
    private fun rest() {
        val awake = tabs.all.filter { it.id in live && !it.space.private }.sortedByDescending { it.seen }
        for (tab in awake.drop(MAX_AWAKE)) live.remove(tab.id)?.close()
    }
    fun close(id: String) {
        val tab = tabs[id] ?: return
        val shown = tabs.current?.id == id
        tabs = tabs.close(id)
        live.remove(id)?.close()
        visits.remove(id)
        keep()
        if (place == Place.Web && shown) { places.remove(Place.Web); if (places.isEmpty()) places += Place.Home }
        if (!tab.space.private) notice = Notice(R.string.tab_closed, action = R.string.undo, act = ::undoClose)
        if (tab.space.private && tabs.inSpace(Space.PRIVATE).isEmpty() && place == Place.Tabs) tabs = tabs.go(Space())
    }
    fun undoClose() { tabs = tabs.undo(); keep() }
    fun closeAll(space: Space) = tabs.inSpace(space).forEach { close(it.id) }
    fun goTo(space: Space) { tabs = tabs.go(space); keep() }
    /** All places for tabs, in the order of the folders. */
    val row: List<Space> get() = listOf(Space()) + folders.map { Space(it.id) }
    fun beside(by: Int) {
        val to = Tabs.beside(row, tabs.space, by)
        if (to == tabs.space || tabs.space.private) return
        val web = place == Place.Web
        goTo(to)
        // On a page the way leads to the last page of that folder. An empty folder shows its own page.
        if (web) tabs.current?.let { show(it.id) } ?: to.folder?.let { places.remove(Place.Web); go(Place.InFolder(it)) } ?: go(Place.Tabs)
    }
    fun showTabs() {
        scope.launch {
            val page = page()
            val taking = capture
            if (place == Place.Web && page != null && taking != null) withTimeoutOrNull(500) {
                page.picture = suspendCancellableCoroutine { done -> taking().accept({ done.resumeWith(Result.success(it)) }, { done.resumeWith(Result.success(null)) }) }?.let(::small)
            }
            go(Place.Tabs)
        }
    }
    private fun small(whole: Bitmap): Bitmap {
        val width = minOf(420, whole.width)
        val height = minOf(whole.height, whole.width * 5 / 4)
        return Bitmap.createScaledBitmap(Bitmap.createBitmap(whole, 0, 0, whole.width, height), width, height * width / whole.width, true)
    }
    /** Writes the open tabs down, a moment after the last change. */
    private fun keep() {
        keeping?.cancel()
        keeping = scope.launch { delay(700); keepNow() }
    }
    fun keepNow() {
        val to = store ?: return
        live.values.forEach { it.takeIf { !it.own }?.let(::note) }
        val now = tabs.keep()
        work.execute { try { to.keep(now) } catch (_: java.io.IOException) { } }
    }
    private fun note(page: Page) {
        tabs[page.tab]?.let { old ->
            val now = old.copy(url = page.url.ifEmpty { old.url }, title = page.title.ifEmpty { if (page.url == old.url) old.title else "" }, state = page.state ?: old.state)
            if (now != old) tabs = tabs.change(page.tab) { now }
        }
    }

    // What pages tell

    override fun changed(page: Page) { if (page.own) follow(page) else { note(page); keep() } }
    override fun visited(page: Page, url: String) {
        val history = store?.history ?: return
        scope.launch { withContext(worker) { history.visit(url, "", System.currentTimeMillis()) }?.let { visits[page.tab] = it; if (page.url == it.url) named(page) } }
    }
    override fun named(page: Page) {
        val visit = visits[page.tab]?.takeIf { it.url == page.url && page.title.isNotEmpty() } ?: return
        val title = page.title
        store?.history?.let { work.execute { it.name(visit, title) } }
    }
    override fun knows(urls: List<String>, answer: (BooleanArray) -> Unit) {
        val history = store?.history ?: return answer(BooleanArray(urls.size))
        scope.launch { answer(withContext(worker) { history.knows(urls).toBooleanArray() }) }
    }
    override fun openBeside(page: Page): Page? = open("", page.space, beside = page.tab, load = false).also { fresh -> scope.launch { show(fresh.tab) } }
    override fun closeAsked(page: Page) = close(page.tab)
    /** The system took the page's process away. It comes back when it is shown again. */
    override fun died(page: Page) {
        if (page.own) { canvas?.close(); canvas = null; (place as? Place.OnBoard)?.let { openBoard(it.id) }; return }
        page.close()
        live.remove(page.tab)
        if (place == Place.Web && tabs.current?.id == page.tab) tabs[page.tab]?.let(::wake)
    }
    override fun download(page: Page, response: WebResponse) {
        if (page.own || response.body == null) return
        ask(Ask.Question(FileName.of(response.headers.entries.find { it.key.equals("content-disposition", true) }?.value, response.uri, null), Ask.Kind.DOWNLOAD,
            { downloads.start(response, page.space.private); notice = Notice(R.string.download_started, action = R.string.show, act = { go(Place.Downloads) }) },
            { response.body?.close() }) { response.body?.close() })
        if (page.url.isEmpty()) close(page.tab)
    }
    override fun otherApp(url: String) {
        try { app.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: android.content.ActivityNotFoundException) { notice = Notice(R.string.no_app) }
    }
    override fun ask(prompt: Ask) { asks += prompt }

    fun openFile(context: Context, file: Download) {
        val place = file.place ?: return
        try { context.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(place, file.type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)) } catch (_: android.content.ActivityNotFoundException) { notice = Notice(R.string.no_app) }
    }

    // Finding in a page

    fun stopFinding() { finding = false; page()?.session?.finder?.clear() }

    // Folders and boards

    fun addTo(folder: String, site: Site) = ask({ it.addMark(folder, site) }) { new ->
        notice = if (new) Notice(R.string.saved_in, folder(folder)?.name.orEmpty(), action = R.string.show, act = { go(Place.InFolder(folder)) }) else Notice(R.string.known)
        refresh()
    }
    fun addFolder(name: String, then: (Folder) -> Unit) = ask({ it.addFolder(name) }) { made -> refresh { then(made) } }
    fun moveTab(id: String, to: Space) {
        val tab = tabs[id] ?: return
        // Sites of a folder have a storage of their own, so the page has to be opened anew there.
        live.remove(id)?.close()
        tabs = tabs.change(id) { it.copy(space = to, state = null) }
        keep()
        if (place == Place.Web && tab.url.isNotEmpty()) show(id)
    }
    private fun openBoard(id: String?) {
        cards = emptyList()
        loadCards(id)
        engine.withPages { base ->
            if (base == null) return@withPages
            val page = canvas ?: Page("", Space(), engine, this, own = true).also { canvas = it; it.open() }
            page.load(Uri.parse(base + "board.html").buildUpon().apply { if (id != null) appendQueryParameter("folder", id) }.build().toString())
        }
    }
    private fun loadCards(id: String?) = ask({ it.cards(id) }) { found -> if ((place as? Place.OnBoard)?.id == id) cards = found.sortedByDescending { it.updated } }
    fun cardsChanged() {
        (place as? Place.OnBoard)?.let { loadCards(it.id) }
        engine.tellAll(JSONObject().put("event", "data"))
        refresh()
    }
    fun note(board: String?, text: String, source: Source? = null, failed: () -> Unit = {}) {
        val (title, body) = if (source == null) noteOf(text) else source.title to "" // as the computer does
        ask({ it.addCard(board, title, body, source) }, failed) {
            notice = Notice(R.string.note_saved_on, boardName(board), action = R.string.show, act = { go(Place.OnBoard(board)) }).takeIf { place !is Place.OnBoard } ?: notice
            cardsChanged()
        }
    }
    fun trash(card: Card) = ask({ it.trashCard(card.id) }) {
        notice = Notice(R.string.note_removed, action = R.string.undo, act = { ask({ it.restoreCard(card.id) }) { cardsChanged() } })
        cardsChanged()
    }
    fun done(task: Task) {
        val home = app.getString(R.string.home_board)
        val list = app.getString(R.string.tasks)
        ask({ it.tick(home, list, task, true) }) { refresh() }
    }
    private fun pageAsks(from: GeckoSession?, what: JSONObject) {
        if (from != canvas?.session) return
        when (what.optString("op")) {
            // A card can come from anywhere, so its link is judged like one from another app.
            "phone_open" -> what.optString("url").let { url -> if (url.substringBefore(':').lowercase() in setOf("mailto", "tel")) otherApp(url) else Address.fromOutside(url)?.let { show(open(it, spaceOfBoard()).tab) } }
            "phone_copy" -> copy(app, what.optString("text"), false)
        }
    }
    /** A stranger's file: it is offered for saving and never opened as a page. */
    private fun pageFile(from: GeckoSession?, name: String, type: String, file: File) {
        val kind = type.lowercase().ifEmpty { "application/octet-stream" }
        val called = FileName.of("filename*=UTF-8''${Uri.encode(name)}", "", MimeTypeMap.getSingleton().getExtensionFromMimeType(kind))
        fun away() { file.delete() }
        if (from != canvas?.session) return away()
        ask(Ask.Question(called, Ask.Kind.DOWNLOAD, { downloads.save(called, kind, file); notice = Notice(R.string.download_started, action = R.string.show, act = { go(Place.Downloads) }) }, ::away, ::away))
    }
    fun boardAs(list: Boolean) { (place as? Place.OnBoard)?.let { places[places.lastIndex] = it.copy(asList = list) } }
    private var looking: Job? = null
    /** Moving a card changes much in a moment, and one look afterwards is enough. */
    private fun pageChanged() {
        looking?.cancel()
        looking = scope.launch { delay(300); (place as? Place.OnBoard)?.let { loadCards(it.id) }; refresh() }
    }
    /** The canvas has a list of all boards, so another one can be there now. */
    private fun follow(page: Page) {
        val now = place as? Place.OnBoard ?: return
        if (page !== canvas || !engine.isOwn(page.url) || page.progress != null) return
        val id = Uri.parse(page.url).getQueryParameter("folder")?.ifEmpty { null }
        if (id == now.id) return
        places[places.lastIndex] = now.copy(id = id)
        cards = emptyList()
        loadCards(id)
    }
    /** Links of a folder's board open in that folder. */
    fun spaceOfBoard(): Space {
        val id = (place as? Place.OnBoard)?.id
        return Space(folder(id)?.id ?: folder(boards.boards.find { it.id == id }?.folder)?.id)
    }

    // Other apps

    /** Only addresses of the web open. */
    fun fromOutside(uri: String?) = whenOpen { Address.fromOutside(uri)?.let { show(open(it, if (tabs.space.private) Space() else tabs.space).tab) } }
    fun searchFor(words: String) = show(open(Go.Search(words).url, page()?.space ?: tabs.space, beside = tabs.current?.id).tab)

    private companion object { const val MAX_AWAKE = 6; const val NEUTRAL = "Android" }
}
