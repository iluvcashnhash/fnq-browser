package browser.fnq.data

import browser.fnq.core.Failure
import browser.fnq.logic.Core
import browser.fnq.logic.CoreError
import java.io.File

/** The core in Rust, `crates/fnq-phone`. It never makes new data in the place of old. */
fun openCore(folder: File, key: ByteArray): Core = try {
    val core = browser.fnq.core.Core.open(folder.path, key)
    Core(core::ask)
} catch (e: Failure.Failed) { throw CoreError(e.code, e.reason) }
