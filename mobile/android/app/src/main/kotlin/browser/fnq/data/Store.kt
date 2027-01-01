package browser.fnq.data

import android.content.Context
import browser.fnq.logic.Fnq
import browser.fnq.logic.History
import browser.fnq.logic.SealedFile
import browser.fnq.logic.SealedLog
import browser.fnq.logic.Tabs
import browser.fnq.logic.WholeCore
import java.io.File
import java.security.GeneralSecurityException

/** Everything that fnq keeps on this phone. Opening it takes a moment and does not belong on the main thread. */
class Store private constructor(val core: WholeCore, val history: History, val downloads: SealedLog, private val tabs: SealedFile) {
    val fnq = Fnq(core)

    /** Open tabs are a convenience: if they cannot be read, the app starts without them. */
    fun tabs(): Tabs = Tabs.from(try { tabs.read()?.decodeToString() } catch (_: GeneralSecurityException) { null })
    fun keep(now: String) = tabs.write(now.toByteArray())

    companion object {
        fun open(context: Context): Store {
            val folder = File(context.noBackupFilesDir, "fnq").apply { mkdirs() }
            val key = StorageKey(File(context.noBackupFilesDir, "key"), { folder.list().orEmpty().isNotEmpty() }).open()
            return Store(
                openCore(File(folder, "core").apply { mkdirs() }, key),
                History(SealedLog(File(folder, "history"), key, "history")),
                SealedLog(File(folder, "downloads"), key, "downloads"),
                SealedFile(File(folder, "tabs"), key, "tabs"),
            )
        }
    }
}
