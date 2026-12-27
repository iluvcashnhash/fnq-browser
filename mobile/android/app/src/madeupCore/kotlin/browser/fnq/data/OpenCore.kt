package browser.fnq.data

import browser.fnq.logic.Core
import browser.fnq.logic.SealedFile
import browser.fnq.madeup.MadeUpCore
import java.io.File

/** Stands in for the core in Rust. Its data is made up, and it is not the format of fnq. */
fun openCore(folder: File, key: ByteArray): Core {
    val file = SealedFile(File(folder, "made-up"), key, "made-up core")
    return MadeUpCore(file.read()?.decodeToString()) { file.write(it.toByteArray()) }
}
