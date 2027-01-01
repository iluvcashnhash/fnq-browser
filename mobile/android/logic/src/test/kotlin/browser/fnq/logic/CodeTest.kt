package browser.fnq.logic

import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import java.io.File
import javax.imageio.ImageIO
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The code of a computer, read without a camera from pictures that are made here. */
class CodeTest {
    private val reader = CodeReader()

    /** What the camera gives: brightness in lines that are longer than the picture is wide. `at` turns a point into another one. */
    private class Picture(val width: Int, val height: Int, at: (Int, Int) -> Int) {
        val row = width + 32
        val light = ByteArray(row * height).also { for (y in 0 until height) for (x in 0 until width) it[y * row + x] = at(x, y).coerceIn(0, 255).toByte() }
    }
    private fun read(p: Picture) = reader.read(p.light, p.row, p.width, p.height)
    private fun code(length: Int) = "FNQ1." + Random(7).let { chance -> String(CharArray(length) { LETTERS[chance.nextInt(LETTERS.length)] }) }
    /** The code in the middle of a grey wall, `dot` points for each of its squares. */
    private fun scene(text: String, dot: Int, dark: Int = 40, bright: Int = 215, noise: Int = 12, turned: Boolean = false): Picture {
        val squares = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 0, 0, mapOf(EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M, EncodeHintType.MARGIN to 4))
        val chance = Random(1)
        return Picture(1280, 960) { a, b ->
            val (x, y) = if (turned) b to 1279 - a else a to b
            val (w, h) = if (turned) 960 to 1280 else 1280 to 960
            val i = Math.floorDiv(x - (w - squares.width * dot) / 2, dot); val j = Math.floorDiv(y - (h - squares.height * dot) / 2, dot)
            val base = if (i !in 0 until squares.width || j !in 0 until squares.height) 120 else if (squares[i, j]) dark else bright
            // Light falls from one side, and a small camera adds its own grain.
            base + a / 40 - 16 + chance.nextInt(-noise, noise + 1)
        }
    }

    @Test fun `the picture with which the camera of the emulator is tried`() {
        val image = ImageIO.read(File(System.getProperty("fnq.extension")!!, "../mobile/android/tools/camera/code.png"))
        val text = read(Picture(image.width, image.height) { x, y -> image.getRGB(x, y) and 255 })!!
        assertEquals(text, ComputerCode.of(text))
        assertTrue(text.startsWith("FNQ1.AQID"))
    }
    @Test fun `short and long codes, upright, turned, and light on dark`() {
        // The long one is one of those that ZXing does not read when they stand upright.
        for (length in listOf(170, 420)) {
            val text = code(length)
            assertEquals(text, read(scene(text, 6)))
            assertEquals(text, read(scene(text, 6, turned = true)))
            assertEquals(text, read(scene(text, 6, dark = 220, bright = 30)))
            assertEquals(text, read(scene(text, 4, dark = 90, bright = 160)))
        }
    }
    @Test fun `a wall without a code, and a torn one, give nothing`() {
        assertNull(read(Picture(640, 480) { x, y -> (x * 7 + y * 13) % 256 }))
        val whole = scene(code(170), 6)
        assertNull(read(Picture(1280, 960) { x, y -> if (x < 640) whole.light[y * whole.row + x].toInt() and 255 else 120 }))
        assertEquals(code(170), read(whole))
    }
    @Test fun `only whole codes of fnq are taken`() {
        val text = code(170)
        assertEquals(text, ComputerCode.of(" $text\n"))
        assertEquals(text, ComputerCode.of(text.chunked(60).joinToString("\r\n")))
        for (other in listOf("", "FNQ1.", "https://example.org/$text", text.lowercase(), "$text?x", text.take(60), "FNQ2." + text.drop(5))) assertNull(other, ComputerCode.of(other))
        assertTrue(ComputerCode.looksLike(text.take(60)))
        assertFalse(ComputerCode.looksLike("WIFI:S:home;;"))
    }

    private companion object { const val LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_" }
}
