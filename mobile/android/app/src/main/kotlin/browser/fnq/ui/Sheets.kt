package browser.fnq.ui

import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import browser.fnq.Browser
import browser.fnq.Place
import browser.fnq.R
import browser.fnq.engine.Held
import browser.fnq.engine.Page
import browser.fnq.logic.Address
import browser.fnq.logic.Card
import browser.fnq.logic.CoreError
import browser.fnq.logic.Site
import browser.fnq.logic.Space
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoView
import org.mozilla.geckoview.WebExtension

@Composable
fun Sheets(browser: Browser, over: Over) {
    fun close() { over.sheet = null }
    when (val sheet = over.sheet) {
        null -> {}
        Over.What.More -> Sheet(::close) { More(browser, over) }
        Over.What.NewFolder -> Sheet(::close) { NewFolder(browser) { close(); browser.goTo(Space(it)); browser.go(Place.InFolder(it)) } }
        is Over.What.PickFolder -> Sheet(::close) { PickFolder(browser, sheet.title, sheet.board) { close(); sheet.then(it) } }
        Over.What.Blocker -> Sheet(::close) { AboutBlocker(browser, over) }
        Over.What.BlockerPopup -> Sheet(::close, scrolls = false) { BlockerPopup(browser) }
    }
    val page = browser.page()?.takeIf { browser.place == Place.Web }
    page?.held?.let { Sheet({ page.held = null }) { HeldLink(browser, over, page, it) } }
    browser.editing?.let { card -> Sheet({ browser.editing = null }) { EditCard(browser, card) } }
}

@Composable
private fun Do(icon: String, text: String, note: String? = null, danger: Boolean = false, onClick: () -> Unit) = Line(text, note = note, danger = danger, onClick = onClick, mark = { Sign(icon) })

@Composable
private fun More(browser: Browser, over: Over) {
    val context = LocalContext.current
    val place = browser.place
    val page = browser.page()?.takeIf { place == Place.Web }
    fun go(to: Place) { over.sheet = null; browser.go(to) }
    if (page != null) {
        fun and(what: () -> Unit): () -> Unit = { over.sheet = null; what() }
        if (page.canGoForward) Do("right", stringResource(R.string.forward), onClick = and { page.session.goForward() })
        Do("repeat", stringResource(R.string.reload), onClick = and(page::reload))
        if (Address.isWeb(page.url)) {
            Do("folder", stringResource(R.string.save_in_folder)) { over.sheet = Over.What.PickFolder(R.string.save_into, false) { it?.let { to -> browser.addTo(to, page.site) } } }
            if (!page.space.private) Do("window", stringResource(R.string.move_tab)) { over.sheet = Over.What.PickFolder(R.string.move_tab, false) { it?.let { to -> browser.moveTab(page.tab, Space(to)) } } }
            Do("link", stringResource(R.string.share), onClick = and { share(context, page.site) })
        }
        Do("search", stringResource(R.string.find_in_page), onClick = and { browser.finding = true })
        Do("window", stringResource(if (page.desktop) R.string.phone_version else R.string.computer_version), onClick = and { page.desktop(!page.desktop) })
        Do("close", stringResource(R.string.close_tab), onClick = and { browser.close(page.tab) })
    }
    if (place is Place.OnBoard) Do(if (place.asList) "board" else "list", stringResource(if (place.asList) R.string.as_canvas else R.string.as_list)) { over.sheet = null; browser.boardAs(list = !place.asList) }
    if (place is Place.InFolder) {
        var sure by remember { mutableStateOf(false) }
        val name = browser.folder(place.id)?.name.orEmpty()
        if (!sure) Do("trash", stringResource(R.string.delete_folder), danger = true) { sure = true }
        else Do("trash", stringResource(R.string.delete_named, name), note = stringResource(R.string.delete_folder_more), danger = true) {
            over.sheet = null
            browser.ask({ it.removeFolder(place.id) }) { browser.engine.runtime.storageController.clearDataForSessionContext(Space(place.id).context!!); browser.go(Place.Home) }
        }
    }
    Do("plus", stringResource(R.string.new_folder)) { over.sheet = Over.What.NewFolder }
    Do("lock", stringResource(R.string.private_tabs)) { browser.goTo(Space.PRIVATE); go(Place.Tabs) }
    Do("history", stringResource(R.string.history)) { go(Place.History) }
    Do("down", stringResource(R.string.downloads)) { go(Place.Downloads) }
    Do("window", stringResource(R.string.connect)) { go(Place.Connect) }
    DefaultBrowser { over.sheet = null }
}

fun share(context: Context, site: Site) = context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT, site.title).putExtra(Intent.EXTRA_TEXT, site.url), null))

/** Offered as long as another app opens the links. It is never asked for unasked. */
@Composable
private fun DefaultBrowser(onDone: () -> Unit) {
    val context = LocalContext.current
    val asked = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { onDone() }
    val roles = if (Build.VERSION.SDK_INT >= 29) context.getSystemService(android.app.role.RoleManager::class.java) else null
    if (Build.VERSION.SDK_INT >= 29 && (roles == null || !roles.isRoleAvailable(android.app.role.RoleManager.ROLE_BROWSER) || roles.isRoleHeld(android.app.role.RoleManager.ROLE_BROWSER))) return
    Do("check", stringResource(R.string.make_default)) {
        asked.launch(if (Build.VERSION.SDK_INT >= 29) roles!!.createRequestRoleIntent(android.app.role.RoleManager.ROLE_BROWSER) else Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS))
    }
}

/** Folders with those inside them. With [board] the board that all share can be chosen too. */
@Composable
fun PickFolder(browser: Browser, title: Int, board: Boolean, onPick: (String?) -> Unit) {
    var making by remember { mutableStateOf(false) }
    if (making) return NewFolder(browser, onPick)
    BigTitle(stringResource(title), Modifier.padding(bottom = 8.dp))
    if (board) Line(stringResource(R.string.shared_board), Modifier.testTag("pick-shared"), onClick = { onPick(null) }, mark = { IconBox("board") })
    @Composable
    fun Level(parent: String?, deep: Int) {
        for (folder in browser.folders.filter { it.parent == parent }) {
            Line(folder.name, Modifier.padding(start = (deep * 20).dp).testTag("pick:${folder.name}"), onClick = { onPick(folder.id) }, mark = { Face(folder, folder.name, 30.dp, 9.dp) })
            if (deep < 6) Level(folder.id, deep + 1)
        }
    }
    Level(null, 0)
    Line(stringResource(R.string.new_folder), Modifier.testTag("pick-new"), onClick = { making = true }, mark = { IconBox("plus") })
}

@Composable
fun NewFolder(browser: Browser, onMade: (String) -> Unit) {
    var name by remember { mutableStateOf(TextFieldValue("")) }
    fun make() { if (name.text.isNotBlank()) browser.addFolder(name.text.trim()) { onMade(it.id) } }
    BigTitle(stringResource(R.string.new_folder), Modifier.padding(bottom = 12.dp))
    TypeField(name, { name = it }, stringResource(R.string.folder_name), "folder-name", focus = true, onGo = ::make)
    Wide(stringResource(R.string.save), Modifier.padding(top = 12.dp).testTag("make-folder"), ::make)
}

@Composable
private fun AboutBlocker(browser: Browser, over: Over) {
    val page = browser.page() ?: return
    val blocker = browser.engine.blocker
    val count = page.blocked.count
    BigTitle(if (blocker == null) stringResource(R.string.blocker_off) else pluralStringResource(R.plurals.blocked, count, count))
    Words(if (blocker == null) stringResource(R.string.blocker_off_more) else stringResource(R.string.blocker_more, blocker.metaData.version), Modifier.padding(vertical = 8.dp), color = Ink.soft)
    if (blocker != null && page.blockerPopup != null) Do("sliders", stringResource(R.string.blocker_here)) { over.sheet = Over.What.BlockerPopup }
}

/** uBlock Origin's own small window, for switching it off on a site that it breaks. */
@Composable
private fun BlockerPopup(browser: Browser) {
    val blocker = browser.engine.blocker ?: return
    val page = browser.page() ?: return
    var popup by remember { mutableStateOf<GeckoSession?>(null) }
    LaunchedEffect(Unit) {
        val session = GeckoSession()
        blocker.setActionDelegate(object : WebExtension.ActionDelegate {
            fun give(): GeckoResult<GeckoSession> { if (!session.isOpen) session.open(browser.engine.runtime); popup = session; return GeckoResult.fromValue(session) }
            override fun onTogglePopup(extension: WebExtension, action: WebExtension.Action) = give()
            override fun onOpenPopup(extension: WebExtension, action: WebExtension.Action) = give()
        })
        page.blockerPopup?.click()
    }
    androidx.compose.runtime.DisposableEffect(Unit) { onDispose { popup?.close() } }
    popup?.let { session -> AndroidView({ GeckoView(it).apply { setViewBackend(GeckoView.BACKEND_TEXTURE_VIEW); setSession(session) } }, Modifier.fillMaxWidth().height(460.dp).testTag("blocker-popup"), onRelease = { it.releaseSession() }) }
}

@Composable
private fun HeldLink(browser: Browser, over: Over, page: Page, held: Held) {
    val context = LocalContext.current
    fun and(what: () -> Unit): () -> Unit = { page.held = null; what() }
    Words(held.link ?: held.picture.orEmpty(), Modifier.padding(bottom = 6.dp), size = 13f, color = Ink.soft, lines = 2)
    held.link?.let { link ->
        Do("plus", stringResource(R.string.open_new_tab), onClick = and { browser.show(browser.open(link, page.space, beside = page.tab).tab) })
        if (!page.space.private) Do("lock", stringResource(R.string.open_private), onClick = and { browser.show(browser.open(link, Space.PRIVATE).tab) })
        Do("folder", stringResource(R.string.save_in_folder), onClick = and { over.sheet = Over.What.PickFolder(R.string.save_into, false) { it?.let { to -> browser.addTo(to, Site(held.text ?: Address.shown(link), link)) } } })
        Do("copy", stringResource(R.string.copy_link), onClick = and { copy(context, link, page.space.private) })
        Do("link", stringResource(R.string.share), onClick = and { share(context, Site(held.text ?: Address.shown(link), link)) })
    }
    held.picture?.let { picture -> Do("picture", stringResource(R.string.open_picture), onClick = and { browser.show(browser.open(picture, page.space, beside = page.tab).tab) }) }
}

/** Writing in a card. If it was changed elsewhere meanwhile, what was written here stays in the field. */
@Composable
private fun EditCard(browser: Browser, card: Card) {
    var title by remember(card.id) { mutableStateOf(TextFieldValue(card.title)) }
    var body by remember(card.id) { mutableStateOf(TextFieldValue(card.body)) }
    var wrong by remember(card.id) { mutableStateOf<String?>(null) }
    TypeField(title, { title = it }, stringResource(R.string.card_title), "card-title")
    TypeField(body, { body = it }, stringResource(R.string.card_body), "card-body", Modifier.padding(top = 8.dp), lines = 12)
    card.source?.let { source ->
        if (source.quote.isNotBlank()) Words(source.quote, Modifier.padding(top = 12.dp), lines = 12)
        Line(source.title, note = Address.shown(source.url), onClick = Address.fromOutside(source.url)?.let { { browser.editing = null; browser.show(browser.open(it, browser.spaceOfBoard()).tab) } }, mark = { Sign("link") })
    }
    wrong?.let { Words(errorText(it), Modifier.padding(top = 8.dp), color = Ink.danger) }
    // An exchange or the board has changed the card meanwhile, or taken it away. Nothing is written over, and nothing typed is lost.
    if (wrong == "conflict" || wrong == "not_found") Wide(stringResource(R.string.save_apart), Modifier.padding(top = 12.dp).testTag("save-apart")) {
        val text = title.text.trim() + "\n" + body.text
        browser.editing = null
        browser.note(card.folder, text) { browser.editing = card }
    }
    Wide(stringResource(R.string.save), Modifier.padding(top = 12.dp).testTag("save-card")) {
        browser.ask({ try { it.saveCard(card, title.text, body.text); null } catch (e: CoreError) { e.code } }) { code -> wrong = code; if (code == null) { browser.editing = null; browser.cardsChanged() } }
    }
    Column(Modifier.padding(top = 4.dp)) { Do("trash", stringResource(R.string.to_trash), danger = true) { browser.editing = null; browser.trash(card) } }
}
