package browser.fnq.logic

import java.io.InputStream
import javax.xml.parsers.DocumentBuilderFactory
import org.w3c.dom.Element

/** One line or area of an icon, as the letters of an SVG path. `stroke` is null for an area. */
data class Shape(val path: String, val fill: Boolean, val stroke: Float?, val moveX: Float = 0f, val moveY: Float = 0f)

/** The icons of the computer's fnq, read from `extension/icons/ui.svg`, so that both have the same ones. */
object Icons {
    private const val LINE = 1.75f

    fun of(svg: InputStream): Map<String, List<Shape>> {
        val symbols = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(svg).getElementsByTagName("symbol")
        return (0 until symbols.length).associate { i ->
            val symbol = symbols.item(i) as Element
            require(symbol.getAttribute("viewBox") == "0 0 24 24") { "${symbol.getAttribute("id")} has another size" }
            symbol.getAttribute("id") to children(symbol).map(::shape)
        }
    }
    private fun children(e: Element) = (0 until e.childNodes.length).mapNotNull { e.childNodes.item(it) as? Element }

    private fun shape(e: Element): Shape {
        fun n(name: String, other: Float = 0f) = e.getAttribute(name).ifEmpty { null }?.toFloat() ?: other
        val path = when (e.tagName) {
            "path" -> e.getAttribute("d")
            "circle" -> oval(n("cx"), n("cy"), n("r"), n("r"))
            "ellipse" -> oval(n("cx"), n("cy"), n("rx"), n("ry"))
            "rect" -> rect(n("x"), n("y"), n("width"), n("height"), n("rx", n("ry")))
            else -> error("icons have no <${e.tagName}>")
        }
        val move = Regex("""translate\((\S+)[ ,]+(\S+)\)""").matchEntire(e.getAttribute("transform"))?.groupValues
        val stroke = if (e.getAttribute("stroke") == "none") null else n("stroke-width", LINE)
        return Shape(path, e.getAttribute("fill") == "currentColor", stroke, move?.get(1)?.toFloat() ?: 0f, move?.get(2)?.toFloat() ?: 0f)
    }
    private fun oval(x: Float, y: Float, rx: Float, ry: Float) = "M${x - rx} ${y}a$rx $ry 0 1 0 ${2 * rx} 0a$rx $ry 0 1 0 ${-2 * rx} 0z"
    private fun rect(x: Float, y: Float, w: Float, h: Float, r: Float) =
        "M${x + r} ${y}h${w - 2 * r}a$r $r 0 0 1 $r ${r}v${h - 2 * r}a$r $r 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a$r $r 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a$r $r 0 0 1 $r ${-r}z"
}
