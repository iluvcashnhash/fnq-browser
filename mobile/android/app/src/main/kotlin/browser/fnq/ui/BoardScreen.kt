package browser.fnq.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import browser.fnq.Browser
import browser.fnq.Place
import browser.fnq.R
import browser.fnq.logic.Address
import browser.fnq.logic.Card

/** A board as the canvas that the computer has, or as a list for reading and writing. */
@Composable
fun BoardScreen(browser: Browser, over: Over, place: Place.OnBoard) = Column(Modifier.fillMaxSize().testTag("board")) {
    val page = browser.canvas
    if (!place.asList) {
        // The canvas has a head and tools of its own.
        Box(Modifier.weight(1f).statusBarsPadding()) { if (page != null) Box(Modifier.fillMaxSize().testTag("canvas")) { PageView(null, page, Modifier.fillMaxSize()) } }
        Bar(browser, solid = true) { Keys(browser) { over.sheet = Over.What.More } }
        return@Column
    }
    Row(Modifier.statusBarsPadding().padding(start = 16.dp, end = 16.dp, top = 8.dp).fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
        Row(Modifier.weight(1f, fill = false).heightIn(min = 48.dp).background(Ink.raised, RoundedCornerShape(14.dp)).border(1.dp, Ink.line, RoundedCornerShape(14.dp)).padding(horizontal = 14.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            Sign("board", tint = Ink.text)
            Words(browser.boardName(place.id), Modifier.semantics { heading() }, weight = FontWeight.Medium, lines = 1)
        }
        Box(Modifier.background(Ink.raised, RoundedCornerShape(14.dp)).border(1.dp, Ink.line, RoundedCornerShape(14.dp))) { Key(stringResource(R.string.as_canvas), onClick = { browser.boardAs(list = false) }) { Sign("board", tint = Ink.text) } }
    }
    Cards(browser, Modifier.weight(1f))
    Bar(browser, solid = true) {
        // What was typed stays until the core has it.
        var typed by rememberSaveable(place.id, stateSaver = TextFieldValue.Saver) { mutableStateOf(TextFieldValue("")) }
        fun save() { val text = typed; if (text.text.isBlank()) return; typed = TextFieldValue(""); browser.note(place.id, text.text) { typed = text } }
        TypeField(typed, { typed = it }, stringResource(R.string.new_note), "new-note", icon = "pen", lines = 5) {
            if (typed.text.isNotBlank()) Key(stringResource(R.string.save), onClick = ::save) { Sign("check", tint = Ink.accent) }
        }
        Keys(browser) { over.sheet = Over.What.More }
    }
}

@Composable
private fun Cards(browser: Browser, modifier: Modifier) {
    val cards = browser.cards.filter { it.art == null || it.title.isNotBlank() || it.body.isNotBlank() }
    val place = rememberLazyListState()
    // A new card comes above the first one. Whoever is at the top sees it, and whoever reads further down is not moved.
    LaunchedEffect(cards.firstOrNull()?.id) { if (place.firstVisibleItemIndex <= 1) place.scrollToItem(0) }
    LazyColumn(modifier.fillMaxWidth().testTag("cards"), place, contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (cards.isEmpty()) item { Words(stringResource(R.string.empty_so_far), color = Ink.soft) }
        items(cards, key = { it.id }) { card -> Note(card) { browser.editing = card } }
    }
}

@Composable
private fun Note(card: Card, onClick: () -> Unit) {
    val tint = Ink.tint(card.color)
    val shape = RoundedCornerShape(15.dp)
    Column(Modifier.fillMaxWidth().clip(shape).background(Ink.mix(tint, .17f, Ink.surface)).border(1.dp, Ink.mix(tint, .34f, Ink.surface), shape).clickable(role = Role.Button, onClick = onClick).padding(horizontal = 13.dp, vertical = 12.dp).testTag("card"), Arrangement.spacedBy(3.dp)) {
        if (card.title.isNotBlank()) Words(card.title, weight = FontWeight.SemiBold)
        if (card.body.isNotBlank()) Words(card.body, lines = 12)
        card.source?.let { source ->
            if (source.quote.isNotBlank()) Words(source.quote, lines = 8)
            Words(Address.shown(source.url), Modifier.padding(top = 3.dp), size = 13f, color = Ink.soft, lines = 1)
        }
    }
}
