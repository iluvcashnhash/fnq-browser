package browser.fnq.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import browser.fnq.Browser
import browser.fnq.Notice
import browser.fnq.Place
import browser.fnq.R
import browser.fnq.logic.Address
import browser.fnq.logic.Folder
import browser.fnq.logic.Site
import browser.fnq.logic.Space
import browser.fnq.logic.Tab

/** Open tabs by folder. A swipe leads to the next folder, as between the desktops of a Mac. */
@Composable
fun TabsScreen(browser: Browser, over: Over) = Column(Modifier.fillMaxSize().testTag("tabs")) {
    val space = browser.tabs.space
    val row = browser.row
    val still = LocalStill.current
    if (space.private) OneSpace(browser, space, Modifier.weight(1f)) else {
        val pager = rememberPagerState(row.indexOf(space).coerceAtLeast(0)) { row.size }
        LaunchedEffect(space, row.size) { val to = row.indexOf(space); if (to >= 0 && to != pager.currentPage) { if (still) pager.scrollToPage(to) else pager.animateScrollToPage(to) } }
        LaunchedEffect(pager.settledPage) { row.getOrNull(pager.settledPage)?.let { if (it != browser.tabs.space && !browser.tabs.space.private) browser.goTo(it) } }
        HorizontalPager(pager, Modifier.weight(1f), key = { row[it].folder ?: "" }) { OneSpace(browser, row[it], Modifier.fillMaxSize()) }
    }
    Bar(browser, solid = true) {
        if (!space.private) Beads(browser, row, space)
        KeyRow {
            Key(stringResource(if (space.private) R.string.leave_private else R.string.private_tabs), onClick = { browser.goTo(if (space.private) Space() else Space.PRIVATE) }) { Sign("lock", tint = if (space.private) Ink.text else Ink.soft) }
            val all = browser.tabs.inSpace(space).filter { Address.isWeb(it.url) }
            val name = browser.folder(space.folder)?.name ?: stringResource(R.string.saved_tabs)
            Key(stringResource(R.string.save_tabs), enabled = all.isNotEmpty() && !space.private, onClick = {
                fun save(to: String) = browser.ask({ it.addWindow(to, name, all.map { tab -> Site(tab.title, tab.url) }) }) { browser.notice = Notice(R.string.saved_in, it.name); browser.refresh() }
                space.folder?.let(::save) ?: run { over.sheet = Over.What.PickFolder(R.string.save_into, false) { it?.let(::save) } }
            }) { Sign("archive", tint = if (all.isEmpty() || space.private) Ink.line else Ink.soft) }
            Key(stringResource(R.string.home), onClick = { browser.go(Place.Home) }) { Sign("fnq", size = 30.dp, tint = Color.White) }
            val number = browser.tabs.inSpace(space).size
            Key(stringResource(R.string.back_to_page), enabled = number > 0, onClick = { browser.tabs.current?.let { browser.show(it.id) } }) { Count(number, Ink.text) }
            Key(stringResource(R.string.new_tab), onClick = { over.typing = true }) { Sign("plus", tint = Ink.text) }
        }
    }
}

@Composable
private fun Beads(browser: Browser, row: List<Space>, now: Space) = Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), Arrangement.Center) {
    for (space in row) {
        val folder = browser.folder(space.folder)
        val name = folder?.name ?: stringResource(R.string.no_folder)
        Box(Modifier.size(38.dp, 48.dp).clickable(role = Role.Tab) { browser.goTo(space) }.semantics { contentDescription = name; selected = space == now }, Alignment.Center) {
            Face(folder, name, 24.dp, 8.dp, .18f, if (space == now) Modifier.border(2.dp, folder.tint, RoundedCornerShape(8.dp)) else Modifier)
        }
    }
}

/** The head of a folder, with its color coming from the upper corner. */
@Composable
fun FolderHead(folder: Folder?, name: String, note: String, icon: String? = null, onClick: (() -> Unit)? = null, end: @Composable () -> Unit = {}) {
    val tint = folder.tint
    Row(
        Modifier.fillMaxWidth().drawBehind { drawRect(Brush.radialGradient(listOf(tint.copy(alpha = .34f), Color.Transparent), Offset(size.width * .2f, -20.dp.toPx()), 320.dp.toPx()), size = androidx.compose.ui.geometry.Size(size.width, 320.dp.toPx())) }
            .statusBarsPadding().padding(start = 18.dp, end = 10.dp, top = 14.dp, bottom = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(Modifier.weight(1f).then(if (onClick == null) Modifier else Modifier.clip(RoundedCornerShape(17.dp)).clickable(role = Role.Button, onClick = onClick)), Arrangement.spacedBy(13.dp), Alignment.CenterVertically) {
            if (icon == null) Face(folder, name, 54.dp, 17.dp) else Box(Modifier.size(54.dp).background(Ink.raised, RoundedCornerShape(17.dp)), Alignment.Center) { Sign(icon, size = 28.dp, tint = Ink.text) }
            Column { BigTitle(name); Words(note, size = 13f, color = Ink.soft) }
        }
        end()
    }
}

@Composable
private fun OneSpace(browser: Browser, space: Space, modifier: Modifier) = Column(modifier) {
    val folder = browser.folder(space.folder)
    val tabs = browser.tabs.inSpace(space)
    val name = if (space.private) stringResource(R.string.private_tabs) else folder?.name ?: stringResource(R.string.no_folder)
    val note = if (tabs.isNotEmpty()) pluralStringResource(R.plurals.open_tabs, tabs.size, tabs.size) else stringResource(if (space.private) R.string.private_more else R.string.no_tabs)
    FolderHead(folder, name, note, icon = if (space.private) "lock" else null, onClick = folder?.let { { browser.go(Place.InFolder(it.id)) } })
    LazyVerticalGrid(GridCells.Adaptive(150.dp), Modifier.fillMaxSize().padding(horizontal = 18.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        items(tabs, key = { it.id }) { TabCard(browser, it, it.id == browser.tabs.lastIn(space)?.id, folder) }
    }
}

@Composable
private fun TabCard(browser: Browser, tab: Tab, now: Boolean, folder: Folder?) {
    val title = tab.title.ifBlank { Address.shown(tab.url) }
    Column(Modifier.height(196.dp).clip(RoundedCornerShape(17.dp)).background(Ink.surface).border(1.dp, if (now) folder?.tint ?: Ink.accent else Ink.line, RoundedCornerShape(17.dp)).clickable(role = Role.Button) { browser.show(tab.id) }.testTag("tab")) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Words(title, Modifier.weight(1f).padding(start = 11.dp), size = 13f, weight = FontWeight.Medium, lines = 1)
            Box(Modifier.size(48.dp).clickable(role = Role.Button) { browser.close(tab.id) }, Alignment.Center) { Sign("close", size = 16.dp, name = stringResource(R.string.close_named, title)) }
        }
        val picture = browser.pageOf(tab.id)?.picture
        Box(Modifier.fillMaxSize().padding(start = 9.dp, end = 9.dp, bottom = 9.dp).clip(RoundedCornerShape(10.dp)).background(Ink.raised), Alignment.Center) {
            if (picture != null) Image(picture.asImageBitmap(), null, Modifier.fillMaxSize(), Alignment.TopCenter, ContentScale.Crop)
            else Words(Address.shown(tab.url).take(1).uppercase(), size = 27f, color = Ink.soft, weight = FontWeight.SemiBold)
        }
    }
}
