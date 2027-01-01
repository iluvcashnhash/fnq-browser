package browser.fnq.logic

/** A computer that is paired with this phone. `seen` is the time of the last exchange in milliseconds, 0 if there was none. */
data class Computer(val id: String, val name: String, val seen: Long)

/** What an exchange has done to this phone. `keptBoth` are cards of which there are two now, `leftAlone` what one side does not know. */
data class Exchanged(val computer: String, val name: String, val added: Long = 0, val changed: Long = 0, val removed: Long = 0, val keptBoth: Long = 0, val leftAlone: Long = 0, val missingFiles: Long = 0)

/**
 * What the core does with the person's computer, see `crates/fnq-phone/README.md`. Every call blocks, and an exchange can take many
 * minutes. What goes wrong is a [CoreError]. Pages have no way here: [Door] knows only [Core].
 */
interface Computers {
    /** Pairs with the computer whose code was read, and exchanges. `name` is what the computer will call the phone. */
    fun pair(code: String, name: String): Exchanged
    fun exchange(computer: String): Exchanged
    /** Breaks off the exchange that runs, from another thread. */
    fun stopExchange()
    fun computers(): List<Computer>
    fun forgetComputer(computer: String)
    /** Takes back on this phone what the last exchange has changed here. */
    fun undoExchange(): Exchanged
}

interface WholeCore : Core, Computers

/** The code that fnq on a computer shows. It is a secret as long as it is valid, so it is never written down, shown or logged. */
object ComputerCode {
    private const val START = "FNQ1."
    private val WHOLE = Regex("FNQ1\\.[A-Za-z0-9_-]{80,4000}")

    /** Whether a text is meant as such a code, even if a part of it got lost. */
    fun looksLike(text: String) = text.trimStart().startsWith(START)
    /** The code in a text that was read or pasted, or null. Mail and chats break long lines, so spaces do not matter. */
    fun of(text: String): String? = text.filterNot { it.isWhitespace() }.takeIf(WHOLE::matches)
}
