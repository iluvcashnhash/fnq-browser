package browser.fnq.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import browser.fnq.Browser
import browser.fnq.Place
import browser.fnq.R
import browser.fnq.logic.Address
import browser.fnq.logic.Hit
import browser.fnq.logic.fold
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private class Found(val icon: String, val title: String, val note: String, val open: () -> Unit)

/** The address field with the keyboard. What fits from the tabs, bookmarks, history and boards stands above it; nothing is sent anywhere for that. */
@Composable
fun AddressScreen(browser: Browser, onClose: () -> Unit) {
    val before = if (browser.place == Place.Web) browser.page()?.url?.takeIf(Address::isWeb).orEmpty() else ""
    var typed by remember { mutableStateOf(TextFieldValue(before, TextRange(0, before.length))) }
    val changed = typed.text != before
    val found by produceState(emptyList<Found>(), typed.text) {
        val asked = fold(typed.text).split(' ').filter { it.isNotEmpty() }
        val kept = browser.store
        if (!changed && before.isNotEmpty() || kept == null) { value = emptyList(); return@produceState }
        fun fits(title: String, url: String) = asked.isNotEmpty() && fold("$title $url").let { text -> asked.all { it in text } }
        val tabs = browser.tabs.all.filter { !it.space.private && fits(it.title, it.url) }.take(3).map { Found("window", it.title.ifBlank { Address.shown(it.url) }, Address.shown(it.url)) { browser.show(it.id) } }
        val marks = browser.marks.filter { fits(it.title.orEmpty(), it.what?.url.orEmpty()) }.take(4).map { Found("bookmark", it.title.orEmpty(), Address.shown(it.what?.url.orEmpty())) { browser.type(it.what?.url.orEmpty()) } }
        val visits = withContext(Dispatchers.Default) { kept.history.find(typed.text, 8) }.map { Found("history", it.title.ifBlank { Address.shown(it.url) }, Address.shown(it.url)) { browser.type(it.url) } }
        value = tabs + marks + visits
        if (typed.text.length > 1) browser.ask({ it.search(typed.text.trim()).take(4) }) { hits: List<Hit> -> value = value + hits.map { Found("board", it.title.ifBlank { it.snippet }, browser.boardName(it.folder)) { browser.go(Place.OnBoard(it.folder, asList = true)) } } }
    }
    // A touch next to the field must not reach the keys under it.
    Column(Modifier.fillMaxSize().background(Ink.ground).pointerInput(Unit) {}.statusBarsPadding().navigationBarsPadding().imePadding().padding(horizontal = 12.dp)) {
        LazyColumn(Modifier.weight(1f).padding(horizontal = 6.dp).testTag("found"), reverseLayout = true) {
            items(found) { one -> Line(one.title, note = one.note, onClick = { onClose(); one.open() }, mark = { IconBox(one.icon) }) }
        }
        TypeField(typed, { typed = it }, stringResource(R.string.search_or_address), "type", Modifier.padding(vertical = 8.dp), icon = "search", focus = true, secret = browser.tabs.space.private, type = KeyboardType.Uri, onGo = { if (typed.text.isNotBlank()) { onClose(); browser.type(typed.text) } }) {
            if (typed.text.isNotEmpty()) Key(stringResource(R.string.clear), onClick = { typed = TextFieldValue("") }) { Sign("close", size = 18.dp) }
        }
    }
}
