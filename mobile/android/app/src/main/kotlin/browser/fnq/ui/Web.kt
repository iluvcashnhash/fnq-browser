package browser.fnq.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeProvider
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionOnScreen
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import browser.fnq.Browser
import browser.fnq.R
import browser.fnq.engine.Fault
import browser.fnq.engine.Page
import browser.fnq.engine.Selected
import browser.fnq.logic.Address
import kotlinx.coroutines.delay
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoSession.SelectionActionDelegate
import org.mozilla.geckoview.GeckoView

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun Web(browser: Browser, over: Over) {
    val page = browser.page() ?: return
    val typing = WindowInsets.isImeVisible && !over.typing
    FullScreen(page.fullScreen)
    Column(Modifier.fillMaxSize().then(if (page.fullScreen) Modifier else Modifier.statusBarsPadding()).testTag("web")) {
        var origin by remember { mutableStateOf(Offset.Zero) }
        Box(Modifier.weight(1f).fillMaxWidth().then(if (typing && !browser.finding) Modifier.imePadding() else Modifier).onGloballyPositioned { origin = it.positionOnScreen() }) {
            PageView(browser, page, Modifier.fillMaxSize())
            page.fault?.let { FaultScreen(it, page) }
            page.selected?.let { Selection(browser, page, it, origin) }
            page.progress?.let { LinearProgressIndicator({ it / 100f }, Modifier.fillMaxWidth().align(Alignment.BottomCenter), Ink.accent, Ink.line, gapSize = 0.dp, drawStopIndicator = {}) }
        }
        if (browser.finding) Finding(browser, page)
        // While something is written on the page, the keyboard needs the room more than the bar does.
        else if (!page.fullScreen && !typing) Bar(browser, solid = true) {
            val shown = Address.shown(page.url)
            val folder = browser.folder(page.space.folder)
            val dot = if (page.space.folder == null) null else folder.tint
            val private = stringResource(R.string.private_tab)
            val label = listOfNotNull(shown, private.takeIf { page.space.private }, folder?.name, stringResource(R.string.not_secure).takeIf { page.secure == false }).joinToString(", ")
            FieldButton(shown, Modifier.testTag("address"), strong = true, dot = dot, label = label, icon = if (page.space.private) "lock" else if (page.secure == false) "alert" else null, onClick = { over.typing = true }) {
                val count = page.blocked.count
                val words = if (browser.engine.blocker == null) stringResource(R.string.blocker_off) else pluralStringResource(R.plurals.blocked, count, count)
                Row(Modifier.testTag("shield").heightIn(min = 48.dp).widthIn(min = 48.dp).clip(RoundedCornerShape(14.dp)).clickable(role = Role.Button) { over.sheet = Over.What.Blocker }.clearAndSetSemantics { contentDescription = words }.padding(horizontal = 8.dp), Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
                    Sign("shield", tint = if (browser.engine.blocker == null) Ink.danger else Ink.soft)
                    if (count > 0) Words("$count", size = 13f, color = Ink.soft)
                }
            }
            Keys(browser) { over.sheet = Over.What.More }
        }
    }
}

/**
 * While a page is being attached, the engine gives its elements without saying which app they are from. On Android 8 that throws
 * an exception in the programs that read the screen, such as TalkBack.
 */
private class EngineView(context: Context) : GeckoView(context) {
    override fun getAccessibilityNodeProvider(): AccessibilityNodeProvider? {
        val engine = super.getAccessibilityNodeProvider() ?: return null
        return object : AccessibilityNodeProvider() {
            override fun createAccessibilityNodeInfo(id: Int) = engine.createAccessibilityNodeInfo(id)?.apply { if (packageName == null) packageName = context.packageName }
            override fun performAction(id: Int, action: Int, with: Bundle?) = engine.performAction(id, action, with)
            override fun findAccessibilityNodeInfosByText(text: String, id: Int) = engine.findAccessibilityNodeInfosByText(text, id)
            override fun findFocus(kind: Int) = engine.findFocus(kind)
            override fun addExtraDataToAccessibilityNodeInfo(id: Int, info: AccessibilityNodeInfo, key: String, with: Bundle?) = engine.addExtraDataToAccessibilityNodeInfo(id, info, key, with)
        }
    }
}

/** The engine's view. There is one, and the session in it changes with the tab. */
@Composable
fun PageView(browser: Browser?, page: Page, modifier: Modifier) {
    AndroidView(
        { context -> EngineView(context).apply { coverUntilFirstPaint(0xff0d1021.toInt()) } }, modifier,
        update = { view ->
            if (view.session !== page.session) { if (view.session != null) view.releaseSession(); view.setSession(page.session) }
            browser?.capture = view::capturePixels
        },
        onRelease = { view -> if (view.session != null) view.releaseSession(); browser?.capture = null },
    )
    DisposableEffect(page) { page.show(true); onDispose { page.show(false) } }
}

@Composable
private fun FullScreen(on: Boolean) {
    val window = LocalActivity.current?.window ?: return
    LaunchedEffect(on) {
        val bars = WindowCompat.getInsetsController(window, window.decorView)
        bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (on) bars.hide(WindowInsetsCompat.Type.systemBars()) else bars.show(WindowInsetsCompat.Type.systemBars())
    }
    DisposableEffect(Unit) { onDispose { WindowCompat.getInsetsController(window, window.decorView).show(WindowInsetsCompat.Type.systemBars()) } }
}

@Composable
private fun FaultScreen(fault: Fault, page: Page) = Column(Modifier.fillMaxSize().background(Ink.ground).verticalScroll(rememberScrollState()).padding(28.dp).testTag("fault"), Arrangement.Center) {
    BigTitle(stringResource(when (fault) { Fault.OFFLINE -> R.string.fault_offline; Fault.NOT_FOUND -> R.string.fault_not_found; Fault.REFUSED -> R.string.fault_refused; Fault.UNSAFE -> R.string.fault_unsafe; Fault.OTHER -> R.string.fault_other }))
    Words(Address.shown(page.url), Modifier.padding(top = 8.dp), color = Ink.soft)
    if (fault == Fault.UNSAFE) Words(stringResource(R.string.fault_unsafe_more), Modifier.padding(top = 8.dp), color = Ink.soft)
    Wide(stringResource(R.string.try_again), Modifier.padding(top = 24.dp)) { page.load(page.url) }
}

fun copy(context: Context, text: String, secret: Boolean = false) = context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("", text).apply {
    // From a private tab: the phone neither shows it in a corner nor sends it to other devices.
    if (secret && Build.VERSION.SDK_INT >= 24) description.extras = android.os.PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) }
})

/** What can be done with selected text, next to it. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Selection(browser: Browser, page: Page, selected: Selected, origin: Offset) {
    val context = LocalContext.current
    fun away() { selected.run(SelectionActionDelegate.ACTION_UNSELECT); page.selected = null }
    Layout({
        Row(Modifier.background(Ink.raised, RoundedCornerShape(15.dp)).border(1.dp, Ink.line, RoundedCornerShape(15.dp)).padding(4.dp).testTag("selection")) {
            val text = selected.text.trim()
            if (text.isNotEmpty() && !selected.editable) Choice("board", stringResource(R.string.to_board)) { page.source(text)?.let { browser.note(page.space.folder, text, it) }; away() }
            if (selected.can(SelectionActionDelegate.ACTION_CUT)) Choice(null, stringResource(R.string.cut)) { selected.run(SelectionActionDelegate.ACTION_CUT) }
            if (text.isNotEmpty() && selected.can(SelectionActionDelegate.ACTION_COPY)) Choice("copy", stringResource(R.string.copy)) { copy(context, selected.text, page.space.private); if (!selected.editable) away() else selected.hide() }
            if (selected.editable && selected.can(SelectionActionDelegate.ACTION_PASTE)) Choice(null, stringResource(R.string.paste)) { selected.run(SelectionActionDelegate.ACTION_PASTE) }
            if (selected.editable && selected.can(SelectionActionDelegate.ACTION_SELECT_ALL)) Choice(null, stringResource(R.string.select_all)) { selected.run(SelectionActionDelegate.ACTION_SELECT_ALL) }
            if (text.isNotEmpty() && !selected.editable) Choice("search", null, stringResource(R.string.search_for)) { browser.searchFor(text.take(300)); away() }
        }
    }, Modifier.fillMaxSize()) { parts, room ->
        val part = parts.single().measure(Constraints(maxWidth = room.maxWidth - 16.dp.roundToPx()))
        val gap = 12.dp.roundToPx()
        val top = (selected.at.top - origin.y).toInt() - part.height - gap
        val under = (selected.at.bottom - origin.y).toInt() + gap * 2
        val y = if (top >= gap) top else if (under + part.height <= room.maxHeight) under else room.maxHeight / 2
        val x = ((selected.at.centerX() - origin.x).toInt() - part.width / 2).coerceIn(8.dp.roundToPx(), maxOf(8.dp.roundToPx(), room.maxWidth - part.width - 8.dp.roundToPx()))
        layout(room.maxWidth, room.maxHeight) { part.place(x, y) }
    }
}
@Composable
private fun Choice(icon: String?, text: String?, name: String? = text, onClick: () -> Unit) = Row(
    Modifier.heightIn(min = 48.dp).clip(RoundedCornerShape(12.dp)).clickable(role = Role.Button, onClick = onClick).semantics(mergeDescendants = true) { name?.let { contentDescription = it } }.padding(horizontal = 12.dp), Arrangement.spacedBy(7.dp), Alignment.CenterVertically,
) {
    icon?.let { Sign(it, size = 18.dp, tint = Ink.text) }
    text?.let { Words(it, size = 14f, weight = FontWeight.Medium, lines = 1) }
}

@Composable
private fun Finding(browser: Browser, page: Page) {
    var typed by remember { mutableStateOf(TextFieldValue("")) }
    var told by remember { mutableStateOf<Pair<Int, Int>?>(null) }
    fun find(flags: Int) {
        val finder = page.session.finder
        finder.displayFlags = GeckoSession.FINDER_DISPLAY_HIGHLIGHT_ALL
        if (typed.text.isEmpty()) { finder.clear(); told = null } else finder.find(typed.text, flags).accept { got -> told = got?.let { it.current to it.total } }
    }
    LaunchedEffect(typed.text) {
        find(GeckoSession.FINDER_FIND_FORWARD)
        // The engine has been seen to find nothing on a page that had the words, just when the keyboard came up. So "none" is asked about again.
        repeat(2) { delay(700); if (typed.text.isNotEmpty() && (told?.second ?: 0) <= 0) find(GeckoSession.FINDER_FIND_FORWARD) }
    }
    Column(Modifier.fillMaxWidth().background(Ink.ground).navigationBarsPadding().imePadding().padding(8.dp)) {
        TypeField(typed, { typed = it }, stringResource(R.string.find_in_page), "find", icon = "search", focus = true, secret = page.space.private, action = ImeAction.Search, onGo = { find(GeckoSession.FINDER_FIND_FORWARD) }) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                told?.let { (now, all) -> Words(if (all <= 0) stringResource(R.string.nothing) else "$now / $all", Modifier.testTag("told"), size = 13f, color = Ink.soft, lines = 1) }
                Key(stringResource(R.string.previous), onClick = { find(GeckoSession.FINDER_FIND_BACKWARDS) }) { Sign("up") }
                Key(stringResource(R.string.next), onClick = { find(GeckoSession.FINDER_FIND_FORWARD) }) { Sign("down") }
                Key(stringResource(R.string.close), onClick = browser::stopFinding) { Sign("close", size = 18.dp) }
            }
        }
    }
}
