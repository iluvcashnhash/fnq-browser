package browser.fnq.madeup

import browser.fnq.logic.Computer
import browser.fnq.logic.CoreError
import browser.fnq.logic.Ended
import browser.fnq.logic.Exchanged
import browser.fnq.logic.Fnq
import browser.fnq.logic.Link
import browser.fnq.logic.Meeting
import java.util.concurrent.Callable
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** One exchange at a time: what the person sees, and when the app begins one by itself. */
class MeetingTest {
    private val threads = List(3) { Executors.newSingleThreadExecutor() }
    private val screen = threads[2]
    @Volatile private var time = 1_000_000_000L
    private val core = MadeUpCore(now = { time })
    private val fnq = Fnq(core)
    private val rest = object : Meeting.Rest { @Volatile override var on = false }
    @Volatile private var link = Link()
    private val ends = CopyOnWriteArrayList<Ended>()
    private val meeting = Meeting(core, threads[0], threads[1], screen, rest, { time }, { link = it }, { ends += it })

    @After fun end() = threads.forEach { it.shutdownNow() }

    private fun press(what: Meeting.() -> Unit) { screen.submit(Callable { meeting.what() }).get(5, TimeUnit.SECONDS) }
    private fun until(what: String, true_: () -> Boolean) {
        val end = System.nanoTime() + 5_000_000_000
        while (System.nanoTime() < end) { if (true_()) return; Thread.sleep(2) }
        throw AssertionError("not in time: $what, $link, $ends")
    }
    /** Everything that was begun has ended. */
    private fun calm() { repeat(3) { for (one in listOf(threads[1], threads[0], screen)) one.submit {}.get(5, TimeUnit.SECONDS) } }
    private fun brings(name: String) { core.computer = { Fnq(it).addFolder(name); Exchanged("desk", "Стол", added = 1) } }
    private fun paired() { brings("Космос"); press { pair(CODE, "Android") }; until("paired") { ends.size == 1 }; ends.clear() }
    private fun names() = fnq.folders().map { it.name }

    @Test fun `a code pairs, and the result is told once`() {
        brings("Космос")
        press { pair(CODE, "Android") }
        until("the end") { ends.isNotEmpty() }
        assertEquals(Ended.Done(Exchanged("desk", "Стол", added = 1), quiet = false), ends.single())
        assertEquals(listOf("Стол"), link.computers.map { it.name })
        assertNull(link.running)
        assertEquals(listOf("Космос"), names())
    }
    @Test fun `while one runs no other begins, and the data can be used`() {
        paired()
        val inside = CountDownLatch(1)
        core.computer = { inside.countDown(); it.waitForStop() }
        press { exchange(link.computers.single()) }
        assertTrue(inside.await(5, TimeUnit.SECONDS))
        assertEquals("Стол", link.running?.name)
        press { pair(CODE, "Android"); exchange(link.computers.single()); byItself(true); undo(); forget(link.computers.single()) }
        fnq.addFolder("Поездка")
        press { stop(); stop() }
        assertTrue(link.running?.stopping != false)
        until("the end") { ends.isNotEmpty() }
        calm()
        assertEquals(listOf<Ended>(Ended.Failed("meet_broken_off", false)), ends.toList())
        assertEquals(1, link.computers.size)
        assertEquals(listOf("Космос", "Поездка"), names())
    }
    @Test fun `breaking off works even before the core has begun`() {
        paired()
        // The core forgets what came before, as the real one does.
        core.computer = { it.waitForStop() }
        press { exchange(link.computers.single()); stop() }
        until("the end") { ends.isNotEmpty() }
        assertEquals(Ended.Failed("meet_broken_off", false), ends.single())
        brings("Ещё")
        press { exchange(link.computers.single()) }
        until("the next one") { ends.size == 2 }
        assertTrue(ends[1] is Ended.Done)
    }
    @Test fun `what goes wrong keeps its code`() {
        core.computer = { throw CoreError("meet_broken", "gone") }
        press { pair(CODE, "Android") }
        until("the end") { ends.isNotEmpty() }
        assertEquals(Ended.Failed("meet_broken", pairing = true), link.ended)
        press { pair("nonsense", "Android") }
        until("the second end") { ends.size == 2 }
        assertEquals(Ended.Failed("meet_bad_code", pairing = true), link.ended)
        assertTrue(link.computers.isEmpty())
    }
    @Test fun `the app exchanges by itself, but not again within some minutes`() {
        press { byItself(true) }; calm()
        assertTrue("nothing is paired", ends.isEmpty())
        paired()
        brings("Второе")
        press { byItself(true) }; calm()
        assertTrue("it was only just done", ends.isEmpty())
        time += Meeting.GAP
        press { byItself(false) }; calm()
        assertTrue("another network", ends.isEmpty())
        press { byItself(true) }
        until("the end") { ends.isNotEmpty() }
        assertTrue((ends.single() as Ended.Done).quiet)
        time += Meeting.GAP - 1
        press { byItself(true) }; calm()
        assertEquals(1, ends.size)
    }
    @Test fun `a computer that does not answer a quiet call is no trouble, but an old one is`() {
        paired()
        for (code in listOf("meet_unreachable", "meet_broken", "meet_stopped")) {
            time += Meeting.GAP
            core.computer = { throw CoreError(code, "") }
            press { byItself(true) }; calm()
            assertNull(link.ended); assertNull(link.running); assertTrue(ends.isEmpty())
        }
        // It was tried just now, so it is left alone for a while.
        brings("Космос 2"); press { byItself(true) }; calm()
        assertTrue(ends.isEmpty())
        time += Meeting.GAP
        core.computer = { throw CoreError("meet_they_are_old", "") }
        press { byItself(true) }
        until("the end") { ends.isNotEmpty() }
        assertEquals(Ended.Failed("meet_they_are_old", false), link.ended)
    }
    @Test fun `what the person wants takes the place of a quiet exchange`() {
        paired()
        time += Meeting.GAP
        val inside = CountDownLatch(1)
        core.computer = { inside.countDown(); it.waitForStop() }
        press { byItself(true) }
        assertTrue(inside.await(5, TimeUnit.SECONDS))
        assertTrue(link.running!!.quiet)
        brings("Поездка")
        press { exchange(link.computers.single()) }
        until("the end") { ends.isNotEmpty() }
        assertFalse((ends.single() as Ended.Done).quiet)
        assertEquals(listOf("Космос", "Поездка"), names())
    }
    @Test fun `of two computers the one that answers is taken`() {
        paired()
        time += 1
        core.computer = { Exchanged("work", "Работа") }
        press { pair(CODE, "Android") }
        until("the second") { link.computers.size == 2 }
        assertEquals(listOf("work", "desk"), link.computers.map { it.id })
        calm(); ends.clear(); time += Meeting.GAP
        var calls = 0
        core.computer = { if (++calls == 1) throw CoreError("meet_unreachable", "") else Exchanged("desk", "Стол") }
        press { byItself(true) }
        until("the end") { ends.isNotEmpty() }
        assertEquals("desk", (ends.single() as Ended.Done).what.computer)
    }
    @Test fun `after an undo nothing begins by itself until the person exchanges`() {
        paired()
        press { undo() }
        until("undone") { ends.isNotEmpty() }
        assertEquals(1, (ends.single() as Ended.Undone).what.removed)
        assertTrue(names().isEmpty())
        ends.clear(); time += Meeting.GAP
        press { byItself(true) }; calm()
        assertTrue(ends.isEmpty())
        press { exchange(link.computers.single()) }
        until("the end") { ends.isNotEmpty() }
        assertFalse(rest.on)
        ends.clear()
        press { undo() }; until("undone again") { ends.size == 1 }
        press { undo() }; until("nothing is left") { ends.size == 2 }
        assertEquals(Ended.Failed(Meeting.NOTHING, false), ends[1])
    }
    @Test fun `a forgotten computer is gone, and what came from it stays`() {
        paired()
        val desk = link.computers.single()
        press { forget(desk) }; calm()
        assertTrue(link.computers.isEmpty())
        assertEquals(listOf("Космос"), names())
        press { exchange(Computer(desk.id, desk.name, 0)) }
        until("the end") { ends.isNotEmpty() }
        assertEquals(Ended.Failed("not_found", false), ends.single())
    }

    private companion object { const val CODE = "FNQ1.made-up" }
}
