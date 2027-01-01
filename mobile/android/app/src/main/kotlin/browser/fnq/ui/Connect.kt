package browser.fnq.ui

import android.Manifest
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.text.format.DateUtils
import android.view.View
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import browser.fnq.Browser
import browser.fnq.Notice
import browser.fnq.Place
import browser.fnq.R
import browser.fnq.logic.Computer
import browser.fnq.logic.ComputerCode
import browser.fnq.logic.Ended
import browser.fnq.logic.Exchanged
import browser.fnq.logic.Meeting
import browser.fnq.logic.Running

/** The computer with which this phone exchanges folders and boards, or how to connect one. */
@Composable
fun ConnectScreen(browser: Browser) = Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().imePadding().padding(horizontal = 20.dp).testTag("connect")) {
    val link = browser.link
    val scroll = rememberScrollState()
    // What has just begun or ended stands at the top.
    LaunchedEffect(link.running != null, link.ended) { if (link.running != null || link.ended != null) scroll.scrollTo(0) }
    Row { Key(stringResource(R.string.back), onClick = { browser.back() }) { Sign("left", tint = Ink.text) } }
    Column(Modifier.weight(1f).verticalScroll(scroll).padding(horizontal = 4.dp)) {
        Words(stringResource(if (link.computers.isEmpty()) R.string.connect else R.string.computer), Modifier.semantics { heading() }, size = 27f, weight = FontWeight.SemiBold)
        link.running?.let { Goes(it) { browser.meeting?.stop() } }
        link.ended?.takeIf { link.running == null }?.let { How(it) }
        if (link.computers.isNotEmpty()) Known(browser)
        if (link.running == null) Pairing(browser, first = link.computers.isEmpty())
        Words(stringResource(R.string.connect_unaudited), Modifier.padding(vertical = 18.dp).testTag("unaudited"), size = 13f, color = Ink.soft)
        if (link.computers.isEmpty() && link.running == null) Wide(stringResource(R.string.open_backup), Modifier.padding(bottom = 16.dp)) { browser.notice = Notice(R.string.backup_later) }
    }
}

@Composable
private fun Part(tag: String, content: @Composable ColumnScope.() -> Unit) = Column(
    Modifier.padding(top = 16.dp).fillMaxWidth().background(Ink.surface, RoundedCornerShape(17.dp)).border(1.dp, Ink.line, RoundedCornerShape(17.dp)).padding(16.dp).testTag(tag), Arrangement.spacedBy(8.dp), content = content,
)

/** An exchange that runs. The core does not tell how far it is, so nothing here pretends to know. */
@Composable
private fun Goes(now: Running, onStop: () -> Unit) = Part("running") {
    StayAwake()
    Words(
        if (now.stopping) stringResource(R.string.exchange_stopping) else if (now.pairing) stringResource(R.string.exchange_pairing) else now.name?.let { stringResource(R.string.exchange_with, it) } ?: stringResource(R.string.exchange_runs),
        Modifier.semantics { liveRegion = LiveRegionMode.Polite }, size = 17f, weight = FontWeight.SemiBold,
    )
    if (!LocalStill.current) LinearProgressIndicator(Modifier.fillMaxWidth().padding(vertical = 4.dp), color = Ink.accent, trackColor = Ink.line)
    Words(stringResource(R.string.exchange_takes), color = Ink.soft)
    Words(stringResource(R.string.exchange_meanwhile), color = Ink.soft)
    if (!now.stopping) Wide(stringResource(R.string.exchange_stop), Modifier.testTag("stop-exchange"), onStop)
}

@Composable
private fun How(ended: Ended) = Part("ended") {
    val title = when (ended) {
        is Ended.Done -> stringResource(R.string.exchange_done_with, ended.what.name)
        is Ended.Undone -> stringResource(R.string.exchange_undone)
        is Ended.Failed -> stringResource(when (ended.code) { "meet_broken_off" -> R.string.exchange_broken_off; Meeting.NOTHING -> R.string.undo_exchange; else -> if (ended.pairing) R.string.connect_failed else R.string.exchange_failed })
    }
    Words(title, Modifier.semantics { heading(); liveRegion = LiveRegionMode.Polite }, size = 17f, weight = FontWeight.SemiBold)
    when (ended) {
        is Ended.Done -> Result(ended.what)
        is Ended.Undone -> { Result(ended.what); Words(stringResource(R.string.undo_exchange_after), color = Ink.soft) }
        // Without a pair there is no next exchange that could go on, only a new code.
        is Ended.Failed -> Words(if (ended.pairing && ended.code == "meet_broken") stringResource(R.string.error_meet_broken_pairing) else if (ended.pairing && ended.code == "meet_broken_off") stringResource(R.string.error_meet_broken_off_pairing) else errorText(ended.code), Modifier.testTag("error:${ended.code}"), color = Ink.soft)
    }
}

/** What has changed here. The core counts only this phone, so nothing is said about the computer. */
@Composable
private fun Result(what: Exchanged) {
    val here = listOf(R.string.result_added to what.added, R.string.result_changed to what.changed, R.string.result_removed to what.removed).filter { it.second > 0 }
    if (here.isEmpty()) Words(stringResource(R.string.result_nothing), color = Ink.soft)
    for ((word, number) in here) Words(stringResource(word, number))
    for ((word, number) in listOf(R.string.result_both to what.keptBoth, R.string.result_missing to what.missingFiles, R.string.result_left to what.leftAlone)) if (number > 0) Words(stringResource(word, number), color = Ink.soft)
}

@Composable
private fun Known(browser: Browser) {
    val context = LocalContext.current
    val free = browser.link.running == null
    var forgetting by remember { mutableStateOf<Computer?>(null) }
    var undoing by remember { mutableStateOf(false) }
    for (one in browser.link.computers) Part("computer:${one.name}") {
        Words(one.name.ifBlank { stringResource(R.string.computer) }, Modifier.semantics { heading() }, size = 17f, weight = FontWeight.SemiBold)
        Words(if (one.seen == 0L) stringResource(R.string.exchange_never) else stringResource(R.string.exchange_last, DateUtils.formatDateTime(context, one.seen, DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_SHOW_TIME)), Modifier.testTag("seen"), color = Ink.soft)
        if (free) {
            Wide(stringResource(R.string.exchange_now), Modifier.testTag("exchange")) { browser.meeting?.exchange(one) }
            Wide(stringResource(R.string.forget_computer), Modifier.testTag("forget")) { forgetting = one }
        }
    }
    if (free) Wide(stringResource(R.string.undo_exchange), Modifier.padding(top = 12.dp).testTag("undo-exchange")) { undoing = true }
    forgetting?.let { one ->
        fun close() { forgetting = null }
        Sheet(::close) {
            BigTitle(stringResource(R.string.forget_named, one.name))
            Words(stringResource(R.string.forget_more), Modifier.padding(vertical = 10.dp), color = Ink.soft)
            Wide(stringResource(R.string.forget), Modifier.testTag("forget-yes")) { close(); browser.meeting?.forget(one) }
            Wide(stringResource(R.string.cancel), Modifier.padding(top = 8.dp), ::close)
        }
    }
    if (undoing) Sheet({ undoing = false }) {
        BigTitle(stringResource(R.string.undo_exchange_sure))
        Words(stringResource(R.string.undo_exchange_more), Modifier.padding(vertical = 10.dp), color = Ink.soft)
        Wide(stringResource(R.string.undo_exchange), Modifier.testTag("undo-yes")) { undoing = false; browser.meeting?.undo() }
        Wide(stringResource(R.string.cancel), Modifier.padding(top = 8.dp)) { undoing = false }
    }
}

/** Two ways for the code to get here: through the camera or through a field. */
@Composable
private fun Pairing(browser: Browser, first: Boolean) {
    val context = LocalContext.current
    var open by remember(first) { mutableStateOf(first) }
    if (!open) return Wide(stringResource(R.string.connect_another), Modifier.padding(top = 12.dp).testTag("another")) { open = true }
    Words(stringResource(R.string.connect_how), Modifier.padding(top = 14.dp), color = Ink.soft)
    if (first) Box(Modifier.padding(vertical = 20.dp).fillMaxWidth(), Alignment.Center) {
        Box(Modifier.size(150.dp).background(Color(0xff05060f), RoundedCornerShape(26.dp)), Alignment.Center) { Corners(Modifier.size(122.dp)); Sign("fnq", size = 62.dp, tint = Color.White) }
    }

    Words(stringResource(R.string.phone_name_what), Modifier.padding(top = 10.dp, bottom = 6.dp), color = Ink.soft)
    var name by remember { mutableStateOf(TextFieldValue(browser.phoneName)) }
    TypeField(name, { name = it.copy(text = it.text.take(40)); browser.phoneName = name.text }, stringResource(R.string.phone_name), "phone-name")

    var refused by remember { mutableStateOf(false) }
    if (context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
        val asked = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { yes -> refused = !yes; if (yes) browser.go(Place.Scan) }
        Wide(stringResource(R.string.scan), Modifier.padding(top = 14.dp).testTag("scan-code")) { if (context.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) browser.go(Place.Scan) else asked.launch(Manifest.permission.CAMERA) }
        if (refused) {
            Words(stringResource(R.string.scan_refused), Modifier.padding(top = 10.dp).semantics { liveRegion = LiveRegionMode.Polite }, color = Ink.soft)
            Wide(stringResource(R.string.open_settings), Modifier.padding(top = 8.dp)) { context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))) }
        }
    }
    CodeField(browser)
    if (first) Column(Modifier.padding(top = 22.dp), Arrangement.spacedBy(12.dp)) {
        Step("check", R.string.connect_direct, R.string.connect_direct_more)
        Step("lock", R.string.connect_sealed, R.string.connect_sealed_more)
        Step("history", R.string.connect_nothing_lost, R.string.connect_nothing_lost_more)
    }
}

/** The code is a secret like a password: it is hidden while it stands here, kept nowhere, and taken off the clipboard when it is used. */
@Composable
private fun CodeField(browser: Browser) {
    val context = LocalContext.current
    val view = LocalView.current
    // No app for passwords sees this field or offers to keep what is in it.
    DisposableEffect(view) { val before = view.importantForAutofill; view.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS; onDispose { view.importantForAutofill = before } }
    var typed by remember { mutableStateOf(TextFieldValue("")) }
    var wrong by remember { mutableStateOf(false) }
    val clips = context.getSystemService(ClipboardManager::class.java)
    var pasted by remember { mutableStateOf(false) }
    fun use(text: String) {
        val code = ComputerCode.of(text)
        typed = TextFieldValue("")
        wrong = code == null
        // The clipboard is looked at only if the code came from there, and anything else on it is the person's own and stays.
        if (pasted && ComputerCode.looksLike(clip(clips))) { if (Build.VERSION.SDK_INT >= 28) clips.clearPrimaryClip() else clips.setPrimaryClip(android.content.ClipData.newPlainText("", "")) }
        pasted = false
        if (code != null) browser.pair(code)
    }
    Words(stringResource(R.string.code_what), Modifier.padding(top = 18.dp, bottom = 6.dp), color = Ink.soft)
    TypeField(typed, { if (it.text.length > typed.text.length + 20) pasted = true; typed = it; wrong = false }, stringResource(R.string.code), "code", secret = true, hidden = true, type = KeyboardType.Password, onGo = { if (typed.text.isNotBlank()) use(typed.text) }) {
        if (typed.text.isEmpty()) Key(stringResource(R.string.code_paste), onClick = { pasted = true; use(clip(clips)) }) { Sign("copy", tint = Ink.accent) }
        else Key(stringResource(R.string.clear), onClick = { typed = TextFieldValue("") }) { Sign("close", size = 18.dp) }
    }
    if (wrong) Words(errorText("meet_bad_code"), Modifier.padding(top = 8.dp).semantics { liveRegion = LiveRegionMode.Polite }.testTag("code-wrong"), color = Ink.danger)
    if (typed.text.isNotBlank()) Wide(stringResource(R.string.connect_do), Modifier.padding(top = 10.dp).testTag("pair")) { use(typed.text) }
}
private fun clip(from: ClipboardManager): String = from.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text?.toString().orEmpty()

@Composable
private fun Step(icon: String, title: Int, more: Int) = Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, Arrangement.spacedBy(11.dp)) {
    Sign(icon, tint = Ink.tint("green"))
    Column { Words(stringResource(title), weight = FontWeight.Medium); Words(stringResource(more), color = Ink.soft) }
}
