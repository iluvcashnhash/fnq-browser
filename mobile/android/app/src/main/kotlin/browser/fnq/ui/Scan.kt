package browser.fnq.ui

import android.view.SurfaceView
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import browser.fnq.Browser
import browser.fnq.Place
import browser.fnq.R
import browser.fnq.engine.CodeCamera
import browser.fnq.logic.ComputerCode

/** Looks for the code of a computer. Every other code is left alone, and nothing of what the camera sees is kept. */
@Composable
fun ScanScreen(browser: Browser) = Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().padding(horizontal = 20.dp).testTag("scan")) {
    val context = LocalContext.current
    var said by remember { mutableStateOf(R.string.scan_how) }
    val camera = remember {
        CodeCamera(context, { text ->
            val code = ComputerCode.of(text)
            // Two pictures of the same code can come right after each other.
            if (code == null) said = R.string.scan_other else if (browser.place == Place.Scan) { browser.back(); browser.pair(code) }
        }) { said = R.string.scan_failed }
    }
    StayAwake()
    Row(verticalAlignment = Alignment.CenterVertically) { Key(stringResource(R.string.back), onClick = { browser.back() }) { Sign("left", tint = Ink.text) }; BigTitle(stringResource(R.string.scan)) }
    Words(stringResource(said), Modifier.padding(start = 4.dp, top = 10.dp, bottom = 14.dp).semantics { liveRegion = LiveRegionMode.Polite }.testTag("scan-says"), color = if (said == R.string.scan_how) Ink.soft else Ink.accent)
    Box(Modifier.weight(1f).fillMaxWidth().padding(bottom = 16.dp), Alignment.TopCenter) {
        // The surface turns the picture itself, but it would stretch it.
        val wide = LocalConfiguration.current.let { it.screenWidthDp > it.screenHeightDp }
        val long = camera.size.width.toFloat() / camera.size.height
        val name = stringResource(R.string.scan_picture)
        Box(Modifier.aspectRatio(if (wide) long else 1 / long, matchHeightConstraintsFirst = wide)) {
            AndroidView({ SurfaceView(it).apply { holder.setFixedSize(camera.size.width, camera.size.height); holder.addCallback(camera) } }, Modifier.fillMaxSize().semantics { contentDescription = name }.testTag("camera"))
            Corners(Modifier.align(Alignment.Center).padding(36.dp).aspectRatio(1f, matchHeightConstraintsFirst = wide).fillMaxSize())
        }
    }
}

/** The screen does not go dark while the person is looking at it and has nothing to touch. */
@Composable
fun StayAwake() {
    val view = LocalView.current
    DisposableEffect(view) { view.keepScreenOn = true; onDispose { view.keepScreenOn = false } }
}

/** Four corners around the place for the code. */
@Composable
fun Corners(modifier: Modifier) = Canvas(modifier) {
    val arm = 34.dp.toPx(); val round = 40.dp.toPx(); val half = round / 2; val pen = Stroke(2.5.dp.toPx(), cap = StrokeCap.Round); val far = size.width
    for ((x, y, from) in listOf(Triple(0f, 0f, 180f), Triple(far - round, 0f, 270f), Triple(far - round, far - round, 0f), Triple(0f, far - round, 90f))) drawArc(Ink.accent, from, 90f, false, Offset(x, y), Size(round, round), style = pen)
    for (a in listOf(0f, far)) {
        drawLine(Ink.accent, Offset(half, a), Offset(arm, a), pen.width, StrokeCap.Round); drawLine(Ink.accent, Offset(far - half, a), Offset(far - arm, a), pen.width, StrokeCap.Round)
        drawLine(Ink.accent, Offset(a, half), Offset(a, arm), pen.width, StrokeCap.Round); drawLine(Ink.accent, Offset(a, far - half), Offset(a, far - arm), pen.width, StrokeCap.Round)
    }
}
