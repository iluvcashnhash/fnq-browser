package browser.fnq.logic

import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.LuminanceSource
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader

/** Finds a QR code in a picture of the camera and gives its text. It keeps nothing of the picture. */
class CodeReader {
    private val reader = QRCodeReader()

    /** `light` has one byte of brightness for each point, and `row` bytes for each line, which can be more than `width`. */
    fun read(light: ByteArray, row: Int, width: Int, height: Int): String? {
        val picture = PlanarYUVLuminanceSource(light, row, height, 0, 0, width, height, false)
        // On a dark page the code can be light on dark.
        return look(picture) ?: look(picture.invert())
    }
    private fun look(picture: LuminanceSource): String? = try {
        reader.decode(BinaryBitmap(HybridBinarizer(picture)), mapOf(DecodeHintType.TRY_HARDER to true)).text
    } catch (_: ReaderException) { null } finally { reader.reset() }
}
