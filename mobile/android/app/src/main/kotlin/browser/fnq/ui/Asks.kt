package browser.fnq.ui

import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import browser.fnq.R
import browser.fnq.engine.Ask
import browser.fnq.engine.May
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneOffset
import java.time.format.DateTimeParseException

/** A question of a site, answered exactly once, also when it is closed without an answer. */
@Composable
fun AskDialog(ask: Ask, onDone: () -> Unit) = key(ask) {
    fun answer(what: () -> Unit) { onDone(); what() }
    val cancel = { answer(ask.cancel) }
    when (ask) {
        is Ask.Message -> Box(null, ask.text, cancel, R.string.ok to cancel, null)
        is Ask.Question -> when (ask.kind) {
            Ask.Kind.SITE -> Box(null, ask.text, cancel, R.string.ok to { answer(ask.yes) }, R.string.cancel to { answer(ask.no) })
            Ask.Kind.LEAVE -> Box(stringResource(R.string.leave_page), stringResource(R.string.leave_page_more), cancel, R.string.leave to { answer(ask.yes) }, R.string.stay to { answer(ask.no) })
            Ask.Kind.SEND_AGAIN -> Box(stringResource(R.string.send_again), stringResource(R.string.send_again_more), cancel, R.string.send to { answer(ask.yes) }, R.string.cancel to { answer(ask.no) })
            Ask.Kind.POPUP -> Box(stringResource(R.string.open_window), ask.text, cancel, R.string.open to { answer(ask.yes) }, R.string.cancel to { answer(ask.no) })
            Ask.Kind.DOWNLOAD -> Box(stringResource(R.string.download_file), ask.text, cancel, R.string.download to { answer(ask.yes) }, R.string.cancel to { answer(ask.no) })
        }
        is Ask.Permission -> Box(
            stringResource(when (ask.what) { May.PLACE -> R.string.may_place; May.NETWORK -> R.string.may_network; May.CAMERA -> R.string.may_camera; May.MICROPHONE -> R.string.may_microphone; May.BOTH -> R.string.may_both }, ask.site),
            null, cancel, R.string.allow to { answer { ask.answer(true) } }, R.string.do_not_allow to { answer { ask.answer(false) } },
        )
        is Ask.Words -> {
            var typed by remember { mutableStateOf(TextFieldValue(ask.given)) }
            Box(null, ask.text, cancel, R.string.ok to { answer { ask.done(typed.text) } }, R.string.cancel to cancel) { TypeField(typed, { typed = it }, ask.text, "words", focus = true, onGo = { answer { ask.done(typed.text) } }) }
        }
        is Ask.SignIn -> {
            var name by remember { mutableStateOf(TextFieldValue(ask.name.orEmpty())) }
            var word by remember { mutableStateOf(TextFieldValue("")) }
            Box(stringResource(R.string.sign_in), browser.fnq.logic.Address.shown(ask.site), cancel, R.string.sign_in to { answer { ask.done(name.text, word.text) } }, R.string.cancel to cancel) {
                TypeField(name, { name = it }, stringResource(R.string.user_name), "user", secret = true)
                // The field is plain Compose, so what is typed is hidden here and the keyboard is told that it is a password.
                TypeField(word, { word = it }, stringResource(R.string.password), "password", Modifier.padding(top = 8.dp), secret = true, type = KeyboardType.Password, hidden = true)
            }
        }
        is Ask.Choose -> {
            var picked by remember { mutableStateOf(ask.choices.filter { it.selected && !it.heading }.map { it.id }.toSet()) }
            Box(ask.text.ifBlank { null }, null, cancel, if (ask.many) R.string.ok to { answer { ask.done(picked.toList()) } } else null, R.string.cancel to cancel) {
                Column(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState())) {
                    for (choice in ask.choices) if (choice.heading) Heading(choice.label) else Line(choice.label, soft = choice.disabled, onClick = if (choice.disabled) null else { { if (ask.many) picked = if (choice.id in picked) picked - choice.id else picked + choice.id else answer { ask.done(listOf(choice.id)) } } }) {
                        if (choice.id in picked) Sign("check", tint = Ink.accent, name = stringResource(R.string.chosen))
                    }
                }
            }
        }
        is Ask.Date -> When(ask, cancel) { given -> answer { ask.done(given) } }
        is Ask.Files -> Files(ask, cancel) { answer(it) }
        is Ask.System -> {
            val context = LocalContext.current
            val asked = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { got -> answer { ask.answer(got.values.any { it }) } }
            LaunchedEffect(Unit) { if (ask.permissions.all { context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }) answer { ask.answer(true) } else asked.launch(ask.permissions.toTypedArray()) }
        }
    }
}

@OptIn(androidx.compose.ui.ExperimentalComposeUiApi::class)
@Composable
private fun Box(title: String?, text: String?, onClose: () -> Unit, yes: Pair<Int, () -> Unit>?, no: Pair<Int, () -> Unit>?, content: (@Composable () -> Unit)? = null) = AlertDialog(
    onClose, { yes?.let { (word, act) -> TextButton(act, Modifier.heightIn(min = 48.dp).testTag("yes")) { Text(stringResource(word)) } } }, Modifier.semantics { testTagsAsResourceId = true }.testTag("ask"),
    { no?.let { (word, act) -> TextButton(act, Modifier.heightIn(min = 48.dp).testTag("no")) { Text(stringResource(word)) } } },
    title = title?.let { { Text(it, fontSize = androidx.compose.ui.unit.TextUnit(19f, androidx.compose.ui.unit.TextUnitType.Sp)) } },
    text = { Column { if (content == null) Column(Modifier.verticalScroll(rememberScrollState())) { text?.let { Words(it, color = Ink.soft) } } else { text?.let { Words(it, Modifier.padding(bottom = 10.dp), color = Ink.soft) }; content() } } },
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun When(ask: Ask.Date, cancel: () -> Unit, onDone: (String) -> Unit) {
    if (ask.time) {
        val given = try { LocalTime.parse(ask.given) } catch (_: DateTimeParseException) { LocalTime.now() }
        val state = rememberTimePickerState(given.hour, given.minute)
        Box(null, null, cancel, R.string.ok to { onDone("%02d:%02d".format(java.util.Locale.ROOT, state.hour, state.minute)) }, R.string.cancel to cancel) { TimePicker(state) }
    } else {
        val given = try { LocalDate.parse(ask.given) } catch (_: DateTimeParseException) { LocalDate.now() }
        val state = rememberDatePickerState(given.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli())
        Box(null, null, cancel, R.string.ok to { state.selectedDateMillis?.let { onDone(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate().toString()) } ?: cancel() }, R.string.cancel to cancel) {
            Column(Modifier.verticalScroll(rememberScrollState())) { DatePicker(state) }
        }
    }
}

@Composable
private fun Files(ask: Ask.Files, cancel: () -> Unit, answer: (() -> Unit) -> Unit) {
    val context = LocalContext.current
    val types = ask.types.ifEmpty { listOf("*/*") }.toTypedArray()
    if (ask.many) {
        val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { files -> if (files.isEmpty()) cancel() else answer { ask.done(context, files) } }
        LaunchedEffect(Unit) { pick.launch(types) }
    } else {
        val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { file -> if (file == null) cancel() else answer { ask.done(context, listOf(file)) } }
        LaunchedEffect(Unit) { pick.launch(types) }
    }
}
