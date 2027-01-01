package browser.fnq.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import browser.fnq.Browser
import browser.fnq.Notice
import browser.fnq.Place
import browser.fnq.R
import kotlinx.coroutines.delay

/** What lies over the screens at the moment. */
class Over {
    sealed interface What {
        data object More : What
        data class PickFolder(val title: Int, val board: Boolean, val then: (String?) -> Unit) : What
        data object NewFolder : What
        data object Blocker : What
        data object BlockerPopup : What
    }
    var sheet by mutableStateOf<What?>(null)
    /** The address field is open. */
    var typing by mutableStateOf(false)
}

@Composable
fun App(browser: Browser, onLeave: () -> Unit) {
    val over = remember { Over() }
    BackHandler { if (over.typing) over.typing = false else if (!browser.back()) onLeave() }
    @OptIn(androidx.compose.ui.ExperimentalComposeUiApi::class)
    Box(Modifier.fillMaxSize().background(Ink.ground).semantics { testTagsAsResourceId = true }) {
        // What the address field covers is not there for TalkBack either.
        Box(Modifier.fillMaxSize().then(if (over.typing) Modifier.clearAndSetSemantics {} else Modifier)) {
            when (val place = browser.place) {
                Place.Home -> Home(browser, over)
                Place.Web -> Web(browser, over)
                Place.Tabs -> TabsScreen(browser, over)
                is Place.InFolder -> FolderScreen(browser, over, place.id)
                is Place.OnBoard -> BoardScreen(browser, over, place)
                Place.History -> HistoryScreen(browser, over)
                Place.Downloads -> DownloadsScreen(browser, over)
                Place.Connect -> ConnectScreen(browser)
                Place.Scan -> ScanScreen(browser)
            }
        }
        if (over.typing) AddressScreen(browser) { over.typing = false }
        browser.notice?.let { NoticeLine(it, Modifier.align(Alignment.TopCenter)) { browser.notice = null } }
    }
    Sheets(browser, over)
    browser.asks.firstOrNull()?.let { AskDialog(it) { browser.asks -= it } }
}

@Composable
private fun NoticeLine(notice: Notice, modifier: Modifier, onClose: () -> Unit) {
    val context = LocalContext.current
    LaunchedEffect(notice.number) {
        // Somebody who needs more time to read or to reach a button has said so in the settings of the phone.
        val time = if (android.os.Build.VERSION.SDK_INT < 29) 6_000 else (context.getSystemService(android.view.accessibility.AccessibilityManager::class.java)
            .getRecommendedTimeoutMillis(5_000, android.view.accessibility.AccessibilityManager.FLAG_CONTENT_TEXT or if (notice.act == null) 0 else android.view.accessibility.AccessibilityManager.FLAG_CONTENT_CONTROLS))
        delay(time.toLong())
        onClose()
    }
    val text = notice.code?.let { errorText(it) } ?: if (notice.word.isEmpty()) stringResource(notice.text) else stringResource(notice.text, notice.word)
    Row(
        modifier.statusBarsPadding().padding(horizontal = 16.dp, vertical = 10.dp).fillMaxWidth().background(Ink.raised, RoundedCornerShape(16.dp)).border(1.dp, Ink.line, RoundedCornerShape(16.dp)).padding(start = 16.dp, end = 6.dp)
            .testTag("notice"),
        Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
    ) {
        Words(text, Modifier.weight(1f).padding(vertical = 14.dp).semantics { liveRegion = LiveRegionMode.Polite }, color = if (notice.code == null) Ink.text else Ink.danger)
        notice.act?.let { act ->
            Box(Modifier.heightIn(min = 48.dp).clickable(role = Role.Button) { onClose(); act() }.padding(horizontal = 12.dp), Alignment.Center) { Words(stringResource(notice.action), color = Ink.accent, weight = FontWeight.SemiBold) }
        }
    }
}

/** The codes of the core in words. */
@Composable
fun errorText(code: String) = stringResource(when (code) {
    "host_stopped" -> R.string.error_host_stopped
    "decrypt" -> R.string.error_decrypt
    "not_found" -> R.string.error_not_found
    "invalid" -> R.string.error_invalid
    "too_large" -> R.string.error_too_large
    "conflict" -> R.string.error_conflict
    "only_computer" -> R.string.error_only_computer
    "meet_bad_code" -> R.string.error_meet_bad_code
    "meet_unreachable" -> R.string.error_meet_unreachable
    "meet_broken" -> R.string.error_meet_broken
    "meet_stopped" -> R.string.error_meet_stopped
    "meet_broken_off" -> R.string.error_meet_broken_off
    "meet_busy" -> R.string.error_meet_busy
    "meet_other_computer" -> R.string.error_meet_other_computer
    "meet_they_are_old" -> R.string.error_meet_they_are_old
    "meet_we_are_old" -> R.string.error_meet_we_are_old
    "meet_rules" -> R.string.error_meet_rules
    "meet_nothing" -> R.string.error_meet_nothing
    else -> R.string.error_storage
})
