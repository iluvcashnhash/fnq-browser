// Tries the finished core the way the app uses it.
import browser.fnq.core.Core
import browser.fnq.core.Failure
import browser.fnq.core.copies
import browser.fnq.core.newKey
import browser.fnq.core.takeCopy
import browser.fnq.core.version
import java.io.File
import java.nio.file.Files
import kotlin.concurrent.thread
import kotlin.system.exitProcess

fun check(good: Boolean, what: String) {
    if (!good) { println("FAILED: $what"); exitProcess(1) }
    println("ok: $what")
}

fun code(work: () -> Unit): String? = try { work(); null } catch (e: Failure.Failed) { e.code }

fun main() {
    val dir = Files.createTempDirectory("fnq").toFile()
    val data = File(dir, "data").path
    val key = newKey()
    check(key.size == 32 && version().isNotEmpty(), "a key and a version")
    Core.open(data, key).use { core ->
        check(core.computers().isEmpty(), "no computer is paired")
        check(code { core.pair("https://example.com/", "Phone") } == "meet_bad_code", "a code of something else is refused")
        check(code { core.exchange("none") } == "not_found", "an unknown computer is told by its code")
        check(core.ask("""{"op":"folder_create","name":"Диплом","parent":null}""").contains("Диплом"), "a folder is made")
        check(core.ask("""{"op":"export"}""").contains("only_computer"), "what only a computer can do")
        var answer = ""
        thread { answer = core.ask("""{"op":"folder_list"}""") }.join()
        check(answer.contains("Диплом"), "asked from another thread")
    }
    check(code { Core.open(data, newKey()) } == "decrypt", "a wrong key is told by its code")
    check(code { Core.open(data, ByteArray(0)) } == "key_missing", "a lost key is told by its code")
    Core.open(data, key).use { check(it.ask("""{"op":"folder_list"}""").contains("Диплом"), "the data is there again") }

    val backups = File(dir, "backups").apply { mkdirs() }
    val name = "fnq 2026-01-02 03-04-05 ab12.fnqbackup"
    File(backups, name).writeText("not one")
    val found = copies(backups.path)
    check(found.map { it.name } == listOf(name) && found[0].source == "ab12" && found[0].made == 1_767_323_045_000, "a backup is found")
    check(code { takeCopy(File(backups, name).path, backups.path, "x", File(dir, "new").path) } != null, "a broken backup is refused")
    dir.deleteRecursively()
    println("ALL FINE")
}
