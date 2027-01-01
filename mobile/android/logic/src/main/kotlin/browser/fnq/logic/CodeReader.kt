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
    private var turned = ByteArray(0)

    /** `light` has one byte of brightness for each point, and `row` bytes for each line, which can be more than `width`. */
    fun read(light: ByteArray, row: Int, width: Int, height: Int): String? {
        val picture = PlanarYUVLuminanceSource(light, row, height, 0, 0, width, height, false)
        // ZXing cannot read about two codes of a hundred when they stand upright, and can when they lie on their side. On a dark page the code can be light on dark.
        val side = onSide(light, row, width, height)
        return look(picture) ?: look(side) ?: look(picture.invert()) ?: look(side.invert())
    }
    private fun onSide(light: ByteArray, row: Int, width: Int, height: Int): LuminanceSource {
        if (turned.size != width * height) turned = ByteArray(width * height)
        for (y in 0 until height) for (x in 0 until width) turned[x * height + height - 1 - y] = light[y * row + x]
        return PlanarYUVLuminanceSource(turned, height, width, 0, 0, height, width, false)
    }
    private fun look(picture: LuminanceSource): String? = try {
        reader.decode(BinaryBitmap(HybridBinarizer(picture)), mapOf(DecodeHintType.TRY_HARDER to true)).text
    } catch (_: ReaderException) { null } finally { reader.reset() }
}
