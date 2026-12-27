package browser.fnq.ui

import android.text.format.DateUtils
import android.text.format.Formatter
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import browser.fnq.Browser
import browser.fnq.R
import browser.fnq.engine.Download
import browser.fnq.logic.Address
import browser.fnq.logic.Space
import browser.fnq.logic.Visit
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private fun dayOf(time: Long): LocalDate = Instant.ofEpochMilli(time).atZone(ZoneId.systemDefault()).toLocalDate()

@Composable
fun HistoryScreen(browser: Browser, over: Over) {
    var typed by remember { mutableStateOf(TextFieldValue("")) }
    var turn by remember { mutableIntStateOf(0) }
    val visits by produceState(emptyList<Visit>(), typed.text, turn, browser.store) { val history = browser.store?.history; value = withContext(Dispatchers.Default) { history?.find(typed.text, 500).orEmpty() } }
    val history = browser.store?.history
    ListScreen(browser, over, R.string.history, "history", {
        var open by remember { mutableStateOf(false) }
        Box {
            Key(stringResource(R.string.clear_history), enabled = visits.isNotEmpty(), onClick = { open = true }) { Sign("trash", tint = if (visits.isEmpty()) Ink.line else Ink.soft) }
            DropdownMenu(open, { open = false }) {
                val now = System.currentTimeMillis()
                val today = LocalDate.now().atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
                for ((words, since) in listOf(R.string.last_hour to now - 3_600_000, R.string.today to today, R.string.all_time to 0L))
                    DropdownMenuItem({ Text(stringResource(words)) }, { open = false; history?.forgetSince(since); turn++ })
            }
        }
    }, { TypeField(typed, { typed = it }, stringResource(R.string.find_in_history), "history-field", icon = "search") }) {
        if (visits.isEmpty()) item { Words(stringResource(R.string.empty_so_far), Modifier.padding(top = 12.dp), color = Ink.soft) }
        for ((day, those) in visits.groupBy { dayOf(it.time) }) {
            item("day $day") { val start = day.atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli(); Heading(if (day == LocalDate.now()) stringResource(R.string.today) else DateUtils.formatDateTime(LocalContext.current, start, DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_SHOW_WEEKDAY)) }
            items(those, key = { it.time }) { visit ->
                val title = visit.title.ifBlank { Address.shown(visit.url) }
                Line(title, note = Address.shown(visit.url), onClick = { browser.show(browser.open(visit.url, browser.tabs.space.takeIf { !it.private } ?: Space()).tab) }, mark = { Letter(title.take(1).uppercase()) }) {
                    Key(stringResource(R.string.remove_named, title), onClick = { history?.forget(visit.url); turn++ }) { Sign("close", size = 16.dp) }
                }
            }
        }
    }
}

@Composable
fun DownloadsScreen(browser: Browser, over: Over) {
    val context = LocalContext.current
    val all = browser.downloads.all
    ListScreen(browser, over, R.string.downloads, "downloads", { Key(stringResource(R.string.clear_list), enabled = all.isNotEmpty(), onClick = browser.downloads::forget) { Sign("trash", tint = if (all.isEmpty()) Ink.line else Ink.soft) } }) {
        if (all.isEmpty()) item { Words(stringResource(R.string.empty_so_far), Modifier.padding(top = 12.dp), color = Ink.soft) }
        items(all) { file ->
            val got = Formatter.formatShortFileSize(context, file.got)
            val note = when (file.state) {
                Download.State.RUNNING -> file.size?.let { stringResource(R.string.got_of, got, Formatter.formatShortFileSize(context, it)) } ?: got
                Download.State.DONE -> if (file.from.isEmpty()) got else "$got, ${Address.shown(file.from)}"
                Download.State.FAILED -> stringResource(R.string.download_failed)
                Download.State.STOPPED -> stringResource(R.string.download_stopped)
            }
            Line(file.name, Modifier.testTag("file"), note = note, soft = file.state != Download.State.DONE, onClick = if (file.state == Download.State.DONE) { { browser.openFile(context, file) } } else null, mark = { IconBox("file") }) {
                if (file.state == Download.State.RUNNING) Key(stringResource(R.string.stop), onClick = file::stop) { Sign("close", size = 16.dp) }
            }
        }
    }
}

@Composable
private fun ListScreen(browser: Browser, over: Over, title: Int, tag: String, action: @Composable () -> Unit, field: (@Composable () -> Unit)? = null, content: androidx.compose.foundation.lazy.LazyListScope.() -> Unit) = Column(Modifier.fillMaxSize().testTag(tag)) {
    androidx.compose.foundation.layout.Row(Modifier.statusBarsPadding().padding(start = 18.dp, end = 10.dp, top = 14.dp), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) { BigTitle(stringResource(title), Modifier.weight(1f)); action() }
    LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(horizontal = 18.dp), content = content)
    Bar(browser, solid = true) { field?.invoke(); Keys(browser) { over.sheet = Over.What.More } }
}
