package browser.fnq.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import browser.fnq.Browser
import browser.fnq.Notice
import browser.fnq.R

/** How the connection to the computer will look. The exchange itself comes with a later piece, and the screen says so. */
@Composable
fun ConnectScreen(browser: Browser) = Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().padding(horizontal = 20.dp).testTag("connect")) {
    Row { Key(stringResource(R.string.back), onClick = { browser.back() }) { Sign("left", tint = Ink.text) } }
    Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 4.dp)) {
        Words(stringResource(R.string.connect), Modifier.semantics { heading() }, size = 27f, weight = FontWeight.SemiBold)
        Words(stringResource(R.string.connect_how), Modifier.padding(top = 10.dp), color = Ink.soft)
        Box(Modifier.padding(vertical = 24.dp).size(246.dp).align(Alignment.CenterHorizontally).background(Color(0xff05060f), RoundedCornerShape(30.dp)), Alignment.Center) {
            Canvas(Modifier.size(210.dp)) {
                val arm = 34.dp.toPx(); val round = 40.dp.toPx(); val pen = Stroke(2.5.dp.toPx(), cap = StrokeCap.Round); val far = size.width
                for ((x, y, from) in listOf(Triple(0f, 0f, 180f), Triple(far - round, 0f, 270f), Triple(far - round, far - round, 0f), Triple(0f, far - round, 90f))) drawArc(Ink.accent, from, 90f, false, Offset(x, y), Size(round, round), style = pen)
                val half = round / 2
                for (a in listOf(0f, far)) {
                    drawLine(Ink.accent, Offset(half, a), Offset(arm, a), pen.width, StrokeCap.Round); drawLine(Ink.accent, Offset(far - half, a), Offset(far - arm, a), pen.width, StrokeCap.Round)
                    drawLine(Ink.accent, Offset(a, half), Offset(a, arm), pen.width, StrokeCap.Round); drawLine(Ink.accent, Offset(a, far - half), Offset(a, far - arm), pen.width, StrokeCap.Round)
                }
            }
            Sign("fnq", size = 118.dp, tint = Color.White)
        }
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Step("check", R.string.connect_direct, R.string.connect_direct_more)
            Step("lock", R.string.connect_sealed, R.string.connect_sealed_more)
            Step("history", R.string.connect_nothing_lost, R.string.connect_nothing_lost_more)
        }
        Words(stringResource(R.string.connect_later), Modifier.padding(vertical = 16.dp).testTag("later"), color = Ink.accent)
    }
    Wide(stringResource(R.string.open_backup), Modifier.padding(bottom = 16.dp)) { browser.notice = Notice(R.string.backup_later) }
}

@Composable
private fun Step(icon: String, title: Int, more: Int) = Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, Arrangement.spacedBy(11.dp)) {
    Sign(icon, tint = Ink.tint("green"))
    Column { Words(stringResource(title), weight = FontWeight.Medium); Words(stringResource(more), color = Ink.soft) }
}
