package browser.fnq.ui

import android.content.Context
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import browser.fnq.Browser
import browser.fnq.Place
import browser.fnq.R
import browser.fnq.logic.Folder
import browser.fnq.logic.Sky
import browser.fnq.logic.Space
import browser.fnq.logic.Spot
import browser.fnq.logic.Task
import java.util.TimeZone
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

@Composable
fun Home(browser: Browser, over: Over) = Box(Modifier.fillMaxSize().testTag("home")) {
    RealSky()
    Column(Modifier.fillMaxSize()) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).statusBarsPadding().padding(horizontal = 18.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Spacer(Modifier.height(112.dp))
            Sign("fnq", size = 64.dp, tint = Color.White)
            Text(stringResource(R.string.where_to), Modifier.padding(top = 14.dp, bottom = 72.dp).semantics { heading() }, color = Ink.text, fontSize = 27.sp, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center, lineHeight = 34.sp)
            browser.broken?.let { Broken(it, browser::openStore) }
            Tiles(browser, over)
            Today(browser)
            Connecting(browser)
            Spacer(Modifier.height(16.dp))
        }
        Bar(browser, solid = false) {
            FieldButton(stringResource(R.string.search_or_address), Modifier.testTag("address"), icon = "search", dot = browser.tabs.space.takeIf { it.folder != null }?.let { browser.folder(it.folder).tint }, onClick = { over.typing = true })
            Keys(browser) { over.sheet = Over.What.More }
        }
    }
}

@Composable
private fun Broken(code: String, onAgain: () -> Unit) = Column(Modifier.fillMaxWidth().padding(bottom = 16.dp).background(Ink.surface, RoundedCornerShape(17.dp)).border(1.dp, Ink.line, RoundedCornerShape(17.dp)).padding(16.dp).testTag("broken")) {
    Words(errorText(code), color = Ink.danger)
    Wide(stringResource(R.string.try_again), Modifier.padding(top = 12.dp), onAgain)
}

@Composable
private fun Tiles(browser: Browser, over: Over) {
    val top = browser.folders.filter { it.parent == null }
    if (browser.store == null) return
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        for (pair in top.chunked(2)) Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            for (folder in pair) Tile(browser, folder, Modifier.weight(1f))
            if (pair.size == 1) Spacer(Modifier.weight(1f))
        }
        if (top.isEmpty()) Line(stringResource(R.string.new_folder), onClick = { over.sheet = Over.What.NewFolder }, mark = { IconBox("plus") })
    }
}

@Composable
private fun Tile(browser: Browser, folder: Folder, modifier: Modifier) {
    val tinted = folder.look.cover.kind == "tint" || folder.look.cover.kind == "solid"
    val ground = if (tinted) Ink.mix(folder.tint, .2f) else Ink.ground
    Column(
        modifier.heightIn(min = 104.dp).clip(RoundedCornerShape(17.dp)).background(ground).border(1.dp, if (tinted) Ink.mix(folder.tint, .32f) else Ink.line, RoundedCornerShape(17.dp))
            .clickable(role = Role.Button) { browser.goTo(Space(folder.id)); browser.go(Place.InFolder(folder.id)) }.padding(13.dp).testTag("folder:${folder.name}"),
        Arrangement.SpaceBetween,
    ) {
        Face(folder, folder.name, 34.dp, 11.dp)
        Column(Modifier.padding(top = 12.dp)) {
            Words(folder.name, weight = FontWeight.Medium, lines = 2)
            Words(holds(browser, folder), size = 13f, color = Ink.soft, lines = 2)
        }
    }
}

/** At most two things, those that are most likely looked for. */
@Composable
fun holds(browser: Browser, folder: Folder): String {
    val open = browser.tabs.inSpace(Space(folder.id)).size
    val boards = browser.boards.boards.count { it.folder == folder.id } + if ((browser.boards.counts[folder.id] ?: 0) > 0) 1 else 0
    val marks = browser.marks.count { it.folder == folder.id && it.what?.kind == "bookmark" }
    val parts = listOf(R.plurals.tabs to open, R.plurals.boards to boards, R.plurals.marks to marks, R.plurals.saved to folder.items.size).filter { it.second > 0 }.take(2)
    return if (parts.isEmpty()) stringResource(R.string.empty_so_far) else parts.map { (word, n) -> pluralStringResource(word, n, n) }.joinToString(", ")
}

@Composable
private fun Today(browser: Browser) {
    val gone = remember { mutableStateOf(emptySet<Task>()) }
    for (task in browser.tasks.filter { it !in gone.value }.take(3)) {
        val name = stringResource(R.string.task_done, task.text)
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Checkbox, onClickLabel = name) { gone.value += task; browser.done(task) }.padding(horizontal = 4.dp).testTag("task"), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            Box(Modifier.size(19.dp).border(1.75.dp, Ink.soft, RoundedCornerShape(6.dp)))
            Words(task.text, Modifier.weight(1f), color = Ink.soft)
        }
    }
}

/** One line that goes away for good once it is answered. */
@Composable
private fun Connecting(browser: Browser) {
    val kept = LocalContext.current.getSharedPreferences("answers", Context.MODE_PRIVATE)
    var asked by remember { mutableStateOf(kept.getBoolean("connect", false)) }
    if (asked) return
    fun answered() { asked = true; kept.edit().putBoolean("connect", true).apply() }
    Line(stringResource(R.string.connect), Modifier.padding(top = 6.dp), soft = true, onClick = { browser.go(Place.Connect) }, mark = { Sign("window", size = 19.dp) }) {
        Key(stringResource(R.string.not_now), onClick = ::answered) { Sign("close", size = 18.dp) }
    }
}

/** The stars that are up there now. They move on once a minute, which nobody sees as movement. */
@Composable
private fun RealSky() {
    val context = LocalContext.current
    val sky by produceState<Sky?>(null) { value = withContext(Dispatchers.Default) { Drawings.of(context).sky } }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(60_000); now = System.currentTimeMillis() } }
    val all = sky ?: return
    val star = Color(0xffbec7ff)
    Canvas(Modifier.fillMaxSize()) {
        val unit = density
        val view = Sky.View(now, Spot.of(TimeZone.getDefault().getOffset(now) / 60_000), size.width / unit, size.height / unit)
        for (figure in all.figures) for (line in figure.lines) line.zipWithNext { a, b ->
            val from = view.place(a) ?: return@zipWithNext
            val to = view.place(b) ?: return@zipWithNext
            drawLine(star, Offset(from.x * unit, from.y * unit), Offset(to.x * unit, to.y * unit), .7f * unit, alpha = (if (figure.main) .16f else .08f) * minOf(from.light, to.light))
        }
        for (one in all.stars) view.place(one.at)?.let { drawCircle(star, one.radius * unit, Offset(it.x * unit, it.y * unit), alpha = one.alpha * it.light) }
    }
}
