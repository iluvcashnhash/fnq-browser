package browser.fnq.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import browser.fnq.Browser
import browser.fnq.Notice
import browser.fnq.Place
import browser.fnq.R
import browser.fnq.logic.Address
import browser.fnq.logic.Folder
import browser.fnq.logic.Go
import browser.fnq.logic.Item
import browser.fnq.logic.Site
import browser.fnq.logic.Space
import browser.fnq.logic.fold

/** All that lies in a folder, in one list, under one field that finds and adds. */
@Composable
fun FolderScreen(browser: Browser, over: Over, id: String) {
    val folder = browser.folder(id)
    if (folder == null) { LaunchedEffect(id) { browser.back() }; return }
    var typed by rememberSaveable(id, stateSaver = TextFieldValue.Saver) { mutableStateOf(TextFieldValue("")) }
    val asked = fold(typed.text).split(' ').filter { it.isNotEmpty() }
    fun fits(vararg texts: String?) = asked.isEmpty() || fold(texts.joinToString(" ") { it.orEmpty() }).let { text -> asked.all { it in text } }
    val space = Space(id)
    val open = browser.tabs.inSpace(space).filter { fits(it.title, it.url) }
    val saved = folder.items.filter { fits(it.title, it.target.url) }
    val (far, near) = saved.partition { it.target.onlyComputer }
    val shelf = browser.marks.filter { it.folder == id && fits(it.title, it.name, it.what?.url) }
    val marks = shelf.filter { it.what?.kind == "bookmark" || it.what?.kind == "repo" }
    val books = shelf.filter { it.what?.kind == "book" }
    val boards = browser.boards.boards.filter { it.folder == id && fits(it.name) }
    val inside = browser.folders.filter { it.parent == id && fits(it.name) }
    val parent = browser.folder(folder.parent)
    val boardName = stringResource(R.string.folder_board)

    Column(Modifier.fillMaxSize().testTag("folder")) {
        FolderHead(folder, folder.name, if (parent == null) holds(browser, folder) else stringResource(R.string.inside, parent.name))
        LazyColumn(Modifier.weight(1f).testTag("holds"), contentPadding = PaddingValues(horizontal = 18.dp)) {
            if (typed.text.isNotBlank()) item("add") { Add(browser, folder, typed.text) { typed = TextFieldValue("") } }
            section(R.string.tabs, open + near) {
                items(open, key = { "tab ${it.id}" }) { tab -> Line(tab.title.ifBlank { Address.shown(tab.url) }, dot = folder.tint, onClick = { browser.show(tab.id) }, mark = { Letter(first(tab.title, tab.url)) }) }
                items(near, key = { "item ${it.id}" }) { SavedItem(browser, folder, it) }
            }
            section(R.string.folders, inside) { items(inside, key = { "folder ${it.id}" }) { one -> Line(one.name, note = holds(browser, one), onClick = { browser.goTo(Space(one.id)); browser.go(Place.InFolder(one.id)) }, mark = { Face(one, one.name, 30.dp, 9.dp) }) } }
            if (fits(boardName) || boards.isNotEmpty()) {
                item("boards") { Heading(stringResource(R.string.boards)) }
                if (fits(boardName)) item("own board") { BoardLine(browser, id, boardName) }
                items(boards, key = { "board ${it.id}" }) { BoardLine(browser, it.id, it.name) }
            }
            section(R.string.books, books) { items(books, key = { "book ${it.id}" }) { Line(it.title.orEmpty(), note = stringResource(R.string.on_computer), soft = true, onClick = null, mark = { IconBox("book") }) } }
            section(R.string.marks, marks) {
                items(marks, key = { "mark ${it.id}" }) { mark ->
                    val url = mark.what?.url.orEmpty()
                    Line(mark.title.orEmpty(), note = Address.shown(url), onClick = { browser.show(browser.open(url, space).tab) }, mark = { Letter(first(mark.title, url)) }) {
                        Remove(mark.title.orEmpty()) { browser.ask({ it.removeMark(mark.id) }) { browser.notice = Notice(R.string.removed, action = R.string.undo, act = { browser.ask({ it.restoreMark(mark.id) }) { browser.refresh() } }); browser.refresh() } }
                    }
                }
            }
            section(R.string.on_computer, far) { items(far, key = { "far ${it.id}" }) { Line(it.title, soft = true, onClick = null, mark = { IconBox("window") }) } }
        }
        Bar(browser, solid = true) {
            TypeField(typed, { typed = it }, stringResource(R.string.find_or_add, folder.name), "folder-field", icon = "search", onGo = { if (typed.text.isNotBlank() && Address.of(typed.text) is Go.Open) { add(browser, folder, typed.text); typed = TextFieldValue("") } }) {
                if (typed.text.isNotEmpty()) Key(stringResource(R.string.clear), onClick = { typed = TextFieldValue("") }) { Sign("close", size = 18.dp) }
            }
            Keys(browser) { over.sheet = Over.What.More }
        }
    }
}

private fun first(title: String?, url: String) = title?.trim().orEmpty().ifEmpty { Address.shown(url) }.take(1).uppercase()
private fun LazyListScope.section(title: Int, holds: List<Any>, content: LazyListScope.() -> Unit) { if (holds.isNotEmpty()) { item("head $title") { Heading(stringResource(title)) }; content() } }

private fun add(browser: Browser, folder: Folder, text: String) {
    val to = Address.of(text)
    if (to is Go.Open) browser.addTo(folder.id, Site(Address.shown(to.url), to.url)) else browser.note(folder.id, text)
}
@Composable
private fun Add(browser: Browser, folder: Folder, text: String, onDone: () -> Unit) = Column(Modifier.padding(top = 4.dp)) {
    if (Address.of(text) is Go.Open) Line(stringResource(R.string.add_mark), note = text, onClick = { add(browser, folder, text); onDone() }, mark = { IconBox("bookmark") })
    else Line(stringResource(R.string.write_thought), note = text, onClick = { add(browser, folder, text); onDone() }, mark = { IconBox("board") })
    Line(stringResource(R.string.search_web), note = text, onClick = { onDone(); browser.show(browser.open(Address.of(text).url, Space(folder.id)).tab) }, mark = { IconBox("search") })
}
@Composable
private fun Remove(name: String, onClick: () -> Unit) = Key(stringResource(R.string.remove_named, name), onClick = onClick) { Sign("close", size = 16.dp) }

@Composable
private fun BoardLine(browser: Browser, id: String?, name: String) {
    val cards = browser.boards.counts[id.orEmpty()] ?: 0
    Line(name, Modifier.testTag("board-line"), note = if (cards == 0) stringResource(R.string.empty_so_far) else pluralStringResource(R.plurals.cards, cards, cards), onClick = { browser.go(Place.OnBoard(id)) }, mark = { IconBox("board") })
}

@Composable
private fun SavedItem(browser: Browser, folder: Folder, item: Item) {
    val space = Space(folder.id)
    val tabs = item.target.tabs
    val note = if (tabs != null) pluralStringResource(R.plurals.tabs, tabs.size, tabs.size) else null
    Line(item.title, note = note, soft = true, onClick = {
        when (item.target.kind) {
            "window" -> tabs?.let { browser.openAsleep(it, space) }
            "search" -> browser.show(browser.open(Go.Search(item.target.query.orEmpty()).url, space).tab)
            else -> Address.fromOutside(item.target.url)?.let { browser.show(browser.open(it, space).tab) }
        }
    }, mark = { if (tabs == null) Letter(first(item.title, item.target.url.orEmpty())) else IconBox("window") }) {
        Remove(item.title) { browser.ask({ it.removeItem(folder.id, item.id) }) { browser.notice = Notice(R.string.removed, action = R.string.undo, act = { browser.ask({ it.restoreItem(folder.id, item.id) }) { browser.refresh() } }); browser.refresh() } }
    }
}
