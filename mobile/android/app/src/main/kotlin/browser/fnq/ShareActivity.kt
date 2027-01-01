package browser.fnq

import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import browser.fnq.logic.Shared
import browser.fnq.ui.FnqTheme
import browser.fnq.ui.PickFolder
import browser.fnq.ui.Sheet
import browser.fnq.ui.Wide
import browser.fnq.ui.Words
import browser.fnq.ui.errorText

/** What another app shares: a link goes into a folder, and a text onto a board. The other app stays open behind it. */
class ShareActivity : ComponentActivity() {
    override fun onCreate(saved: Bundle?) {
        enableEdgeToEdge(SystemBarStyle.dark(0), SystemBarStyle.dark(0))
        super.onCreate(saved)
        val what = if (intent.action == Intent.ACTION_SEND) Shared.of(intent.getStringExtra(Intent.EXTRA_SUBJECT), intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()) else null
        if (what == null) return finish()
        val browser = (application as FnqApp).browser
        setContent {
            var sent by remember { mutableStateOf(false) }
            // Only the outcome of this very thing closes the sheet, not a line that was there before.
            fun send(how: () -> Unit) { browser.notice = null; sent = true; how() }
            val notice = browser.notice
            if (sent && notice != null) {
                val text = notice.code?.let { errorText(it) } ?: if (notice.word.isEmpty()) stringResource(notice.text) else stringResource(notice.text, notice.word)
                LaunchedEffect(Unit) { Toast.makeText(applicationContext, text, Toast.LENGTH_LONG).show(); browser.notice = null; finish() }
            }
            if (!sent) FnqTheme {
                Sheet(::finish) {
                    val broken = browser.broken
                    if (broken != null) { Words(errorText(broken)); Wide(stringResource(R.string.try_again), onClick = browser::openStore) }
                    else if (browser.store != null) when (what) {
                        is Shared.Page -> { Words(what.site.title, lines = 2); PickFolder(browser, R.string.save_into, board = false) { it?.let { to -> send { browser.addTo(to, what.site) } } } }
                        is Shared.Words -> { Words(what.text, lines = 4); PickFolder(browser, R.string.to_which_board, board = true) { send { browser.note(it, what.text) } } }
                    }
                }
            }
        }
    }
}
