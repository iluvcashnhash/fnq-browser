package browser.fnq.data

import browser.fnq.core.Failure
import browser.fnq.logic.Computer
import browser.fnq.logic.CoreError
import browser.fnq.logic.Exchanged
import browser.fnq.logic.WholeCore
import java.io.File

/** The core in Rust, `crates/fnq-phone`. It never makes new data in the place of old. */
fun openCore(folder: File, key: ByteArray): WholeCore = RustCore(known { browser.fnq.core.Core.open(folder.path, key) })

private class RustCore(private val core: browser.fnq.core.Core) : WholeCore {
    override fun ask(request: String) = core.ask(request)
    override fun pair(code: String, name: String) = known { core.pair(code, name) }.plain()
    override fun exchange(computer: String) = known { core.exchange(computer) }.plain()
    override fun stopExchange() = core.stopExchange()
    override fun computers() = known { core.computers() }.map { Computer(it.id, it.name, it.seen) }
    override fun forgetComputer(computer: String) = known { core.forgetComputer(computer) }
    override fun undoExchange() = known { core.undoExchange() }.plain()
}

private fun browser.fnq.core.Exchanged.plain() = Exchanged(computer, name, added.toLong(), changed.toLong(), removed.toLong(), keptBoth.toLong(), leftAlone.toLong(), missingFiles.toLong())

private fun <T> known(call: () -> T): T = try { call() } catch (e: Failure.Failed) { throw CoreError(e.code, e.reason) }
