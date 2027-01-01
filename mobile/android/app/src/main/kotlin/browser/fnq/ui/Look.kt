package browser.fnq.ui

import android.content.Context
import android.provider.Settings
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import browser.fnq.logic.Folder
import browser.fnq.logic.Icons
import browser.fnq.logic.Shape
import browser.fnq.logic.Sky

/** The colors of `extension/ui.css`. fnq is dark on every device. */
object Ink {
    val ground = Color(0xff0d1021)
    val surface = Color(0xff151930)
    val raised = Color(0xff1c2140)
    val text = Color(0xffe8eaf7)
    val soft = Color(0xff9ba2c6)
    val line = Color(0xff272d4d)
    val accent = Color(0xffaab6ff)
    val danger = Color(0xffffa8a0)
    private val tints = mapOf(
        "pink" to Color(0xffff7fb0), "purple" to Color(0xffab8bff), "blue" to Color(0xff6ea2ff), "cyan" to Color(0xff4fc8d8), "green" to Color(0xff5cc98b),
        "yellow" to Color(0xfff7c744), "orange" to Color(0xffff9d57), "red" to Color(0xffff7a70),
    )
    fun tint(color: String?) = tints[color] ?: Color(0xff8d8aa5)
    /** A color mixed into a ground, in the same way as `color-mix(in oklab, …)`. */
    fun mix(tint: Color, part: Float, ground: Color = Ink.ground) = lerp(ground, tint, part)
}
val Folder?.tint get() = Ink.tint(this?.color)

/** Drawings that come from the computer's fnq. They are read once, away from the screen. */
class Drawings(private val context: Context) {
    private fun icons(file: String) = context.assets.open("fnq/$file").use(Icons::of).mapValues { (_, shapes) -> shapes.map(::Line) }
    val ui by lazy { icons("ui.svg") }
    val signs by lazy { icons("signs.svg") }
    val sky by lazy { context.assets.open("fnq/stars.json").use(Sky::of) }

    class Line(val shape: Shape) { val path: Path = PathParser().parsePathString(shape.path).toPath() }
    companion object {
        @Volatile private var one: Drawings? = null
        fun of(context: Context) = one ?: synchronized(this) { one ?: Drawings(context.applicationContext).also { made -> one = made; Thread { made.ui; made.signs; made.sky }.start() } }
    }
}

/** Whether the person has switched moving pictures off in the settings of the phone. */
val LocalStill = staticCompositionLocalOf { false }

@Composable
fun FnqTheme(content: @Composable () -> Unit) {
    val context = LocalContext.current
    val still = remember { Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f }
    val colors = darkColorScheme(
        primary = Ink.accent, onPrimary = Ink.ground, background = Ink.ground, onBackground = Ink.text, surface = Ink.surface, onSurface = Ink.text,
        surfaceVariant = Ink.raised, onSurfaceVariant = Ink.soft, outline = Ink.line, outlineVariant = Ink.line, error = Ink.danger, onError = Ink.ground,
        surfaceContainer = Ink.surface, surfaceContainerLow = Ink.surface, surfaceContainerHigh = Ink.raised, surfaceContainerHighest = Ink.raised, scrim = Color(0xff05060f),
        secondaryContainer = Ink.raised, onSecondaryContainer = Ink.text,
    )
    CompositionLocalProvider(LocalStill provides still) { MaterialTheme(colorScheme = colors, content = content) }
}

/** An icon of `ui.svg`. Without a [name] for a screen reader it is only decoration. */
@Composable
fun Sign(id: String, modifier: Modifier = Modifier, size: Dp = 22.dp, tint: Color = Ink.soft, name: String? = null, ofFolder: Boolean = false) {
    val drawings = Drawings.of(LocalContext.current)
    val lines = (if (ofFolder) drawings.signs else drawings.ui)[id].orEmpty()
    Canvas(modifier.size(size).then(if (name == null) Modifier else Modifier.semantics { contentDescription = name })) {
        scale(this.size.width / 24f, pivot = androidx.compose.ui.geometry.Offset.Zero) {
            for (line in lines) translate(line.shape.moveX, line.shape.moveY) {
                if (line.shape.fill) drawPath(line.path, tint)
                line.shape.stroke?.let { drawPath(line.path, tint, style = Stroke(it, cap = StrokeCap.Round, join = StrokeJoin.Round)) }
            }
        }
    }
}
