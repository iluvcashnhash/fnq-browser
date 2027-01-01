package browser.fnq.logic

import java.util.concurrent.Executor

/** What the screen shows of the connection with the computer. */
data class Link(val computers: List<Computer> = emptyList(), val running: Running? = null, val ended: Ended? = null)

/** An exchange on its way. A [quiet] one was begun by the app and not by the person. */
data class Running(val name: String?, val pairing: Boolean, val quiet: Boolean, val stopping: Boolean = false)

/** How the last one went. It stays until the next begins. */
sealed interface Ended {
    data class Done(val what: Exchanged, val quiet: Boolean) : Ended
    data class Undone(val what: Exchanged) : Ended
    data class Failed(val code: String, val pairing: Boolean) : Ended
}

/**
 * One exchange at a time, and what becomes of it. Everything here is called on the thread of the screen, and [tell] and [ended] come
 * there too. The core is asked on [calls], where an exchange may take as long as it likes, and on [small], where nothing waits for it.
 */
class Meeting(
    private val core: Computers, private val calls: Executor, private val small: Executor, private val screen: Executor,
    private val rest: Rest, private val now: () -> Long, private val tell: (Link) -> Unit, private val ended: (Ended) -> Unit,
) {
    /** Kept across starts: after an undo nothing begins by itself, or it would bring back at once what was taken back. */
    interface Rest { var on: Boolean }

    private var shown = Link()
        set(value) { field = value; tell(value) }
    private var tried: Long? = null
    private var next: (() -> Unit)? = null
    private val gate = Any()
    /** The exchange that the core works on. */
    private var going: Any? = null

    /** Reads which computers are paired. */
    fun look() = small.execute { val all = known(); screen.execute { shown = shown.copy(computers = all) } }
    private fun known(): List<Computer> = try { core.computers().sortedByDescending { it.seen } } catch (_: CoreError) { emptyList() }

    fun pair(code: String, name: String) = begin(Running(null, pairing = true, quiet = false)) { core.pair(code, name) }
    fun exchange(computer: Computer) = begin(Running(computer.name, pairing = false, quiet = false)) { core.exchange(computer.id) }

    /** When the app is opened: quietly, and not again within [GAP]. `near` says that the phone is in a network where a computer can be. */
    fun byItself(near: Boolean) {
        if (!near || rest.on || shown.running != null || soon(tried)) return
        tried = now()
        small.execute {
            val all = known()
            screen.execute {
                shown = shown.copy(computers = all)
                if (all.isNotEmpty() && all.none { soon(it.seen) }) begin(Running(all.singleOrNull()?.name, pairing = false, quiet = true)) { first(all) }
            }
        }
    }
    private fun soon(time: Long?) = time != null && now() - time in 0 until GAP
    /** With several computers, the one that answers. */
    private fun first(all: List<Computer>): Exchanged {
        var wrong: CoreError? = null
        for (one in all) try { return core.exchange(one.id) } catch (e: CoreError) { wrong = e; if (e.code != "meet_unreachable") break }
        throw wrong!!
    }

    private fun begin(how: Running, call: () -> Exchanged) {
        shown.running?.let { now ->
            // What the person wants does not wait for what the app has begun by itself.
            if (now.quiet && !how.quiet) { next = { begin(how, call) }; stop() }
            return
        }
        shown = shown.copy(running = how, ended = null)
        val mine = Any()
        synchronized(gate) { going = mine }
        calls.execute {
            val end: Ended = try { Ended.Done(call(), how.quiet) } catch (e: CoreError) { Ended.Failed(e.code, how.pairing) } finally { synchronized(gate) { going = null } }
            val all = known()
            screen.execute {
                if (end is Ended.Done && !how.quiet) rest.on = false
                // Nobody has asked for a quiet one, so its harmless ends are not worth a word.
                val said = end.takeUnless { how.quiet && it is Ended.Failed && it.code in HARMLESS }
                shown = Link(all, null, said)
                said?.let(ended)
                next?.let { next = null; it() }
            }
        }
    }

    /** Breaks off what runs. The core forgets this if it comes a moment too early, so it is said until the exchange has ended. */
    fun stop() {
        val running = shown.running ?: return
        if (running.stopping) return
        shown = shown.copy(running = running.copy(stopping = true))
        val mine = synchronized(gate) { going } ?: return
        Thread({
            while (synchronized(gate) { (going === mine).also { if (it) core.stopExchange() } }) Thread.sleep(AGAIN)
        }, "fnq stop").apply { isDaemon = true }.start()
    }

    fun undo() {
        if (shown.running != null) return
        small.execute {
            val end: Ended = try { Ended.Undone(core.undoExchange()) } catch (e: CoreError) { Ended.Failed(if (e.code == "not_found") NOTHING else e.code, false) }
            val all = known()
            screen.execute { if (end is Ended.Undone) rest.on = true; shown = shown.copy(computers = all, ended = end); ended(end) }
        }
    }
    fun forget(computer: Computer) {
        if (shown.running != null) return
        small.execute {
            val wrong = try { core.forgetComputer(computer.id); null } catch (e: CoreError) { Ended.Failed(e.code, false) }
            val all = known()
            screen.execute { shown = shown.copy(computers = all, ended = wrong); wrong?.let(ended) }
        }
    }

    companion object {
        const val GAP = 10 * 60_000L
        private const val AGAIN = 200L
        /** There is no exchange that could be undone. */
        const val NOTHING = "meet_nothing"
        private val HARMLESS = setOf("meet_unreachable", "meet_broken", "meet_broken_off", "meet_busy", "meet_stopped", "not_found")
    }
}
