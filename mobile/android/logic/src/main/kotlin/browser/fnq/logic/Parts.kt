package browser.fnq.logic

import java.io.File
import java.util.Base64

/** Puts a file of fnq's own page together that comes in parts. One at a time, and never more than [most] bytes. */
class Parts(private val folder: File, private val most: Long = 32L * 1024 * 1024) {
    private var id = ""
    private var file: File? = null

    /** Gives the whole file with its last part, and null before that. */
    @Synchronized fun add(id: String, data: String, last: Boolean): File? {
        if (id.isEmpty()) throw CoreError("invalid", "a part of no file")
        if (id != this.id) { drop(); folder.mkdirs(); this.id = id; file = File.createTempFile("board", null, folder) }
        // A file that was refused stays refused, whatever still comes of it.
        val now = file ?: throw CoreError("invalid", "this file was refused")
        val bytes = try { Base64.getDecoder().decode(data) } catch (_: IllegalArgumentException) { drop(); throw CoreError("invalid", "not Base64") }
        if (now.length() + bytes.size > most) { drop(); throw CoreError("phone_large", "more than $most bytes") }
        now.appendBytes(bytes)
        if (!last) return null
        this.id = ""; file = null
        return now
    }
    private fun drop() { file?.delete(); file = null }
}
