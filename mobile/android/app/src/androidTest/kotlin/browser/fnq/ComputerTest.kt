package browser.fnq

import android.content.ClipData
import android.content.ClipboardManager
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import browser.fnq.logic.Ended
import browser.fnq.logic.Meeting
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** The phone and a made-up computer, each with the real core, over a real connection. */
@RunWith(AndroidJUnit4::class)
class ComputerTest {
    private val browser get() = Phone.browser
    private val link get() = Phone.main { browser.link }

    @Before fun begin() { Sites.open(); Desk.new() }

    private fun connect() { Phone.main { browser.go(Place.Connect) }; Phone.find(Phone.tag("connect")) }
    private fun paste(code: String) {
        Phone.main { Phone.context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("", code)) }
        Phone.reach(Phone.named(R.string.code_paste)); Phone.press(Phone.named(R.string.code_paste))
    }
    private fun pair() { connect(); paste(Desk.invite()); Phone.find(Phone.tag("ended")); Phone.until("it is paired") { link.computers.size == 1 && link.ended is Ended.Done } }
    private fun exchange() { Phone.reach(Phone.tag("exchange")); Phone.press(Phone.tag("exchange")) }
    private fun failed(code: String) { Phone.find(Phone.tag("error:$code")); Phone.until("$code is the end") { (link.ended as? Ended.Failed)?.code == code } }
    private fun names() = Phone.fnq { it.folders() }.map { it.name }.sorted()

    @Test fun folders_and_cards_go_both_ways() {
        Phone.start()
        val trip = Phone.folder("Поездка", "green", "🏔️")
        Phone.fnq { it.addCard(trip.id, "Взять палатку", "С телефона") }
        connect()
        Phone.reach(Phone.tag("phone-name")); Phone.type("phone-name", "Карман", go = false)
        val code = Desk.invite()
        paste(code)
        Phone.find(Phone.tag("ended"))
        Phone.until("the computer is known") { link.computers.map { it.name } == listOf("Made-up desk") }
        val first = (link.ended as Ended.Done).what
        assertTrue("$first", first.added >= 9 && first.removed == 0L)

        // Both have both now
        assertEquals(listOf("Поездка", "Созвездия"), names())
        assertEquals(listOf("Поездка", "Созвездия"), Desk.fnq.folders().map { it.name }.sorted())
        assertEquals("С телефона", Desk.fnq.cards(trip.id).single { it.title == "Взять палатку" }.body)
        val end = Desk.ends().last().getValue("report").jsonObject
        assertEquals(JsonPrimitive("Карман") to JsonPrimitive(true), end["name"] to end["finished"])
        Phone.press(Phone.named(R.string.back)); Phone.main { browser.go(Place.Home) }
        Phone.press(Phone.tag("folder:Созвездия"))
        Phone.find(By.text("Карта неба"))
        val stars = Phone.main { browser.folders.single { it.name == "Созвездия" } }
        Phone.main { browser.go(Place.OnBoard(stars.id)) }
        Phone.boardAsList()
        Phone.find(By.text("Денеб"))

        // The code is nowhere any more
        val secret = code.substring(50, 80)
        val kept = Phone.context.dataDir.walk().onEnter { it.name != "lib" }.filter { it.isFile && it.canRead() }.filter { secret in String(it.readBytes(), Charsets.ISO_8859_1) }.toList()
        assertEquals(emptyList<Any>(), kept)
        assertFalse("the code is in the log", secret in Phone.shell("logcat -d"))
        val clip = Phone.main { Phone.context.getSystemService(ClipboardManager::class.java).primaryClip?.getItemAt(0)?.text?.toString().orEmpty() }
        assertFalse("the code is on the clipboard", secret in clip)

        // Later, with the board open on the screen
        Desk.fnq.addCard(stars.id, "Гамма Лебедя", "Позже")
        Phone.fnq { it.addCard(trip.id, "Взять фонарь", "") }
        Desk.listen()
        Phone.main { browser.meeting!!.exchange(browser.link.computers.single()) }
        Phone.find(By.text("Гамма Лебедя"))
        Phone.until("the card is on the computer") { Desk.fnq.cards(trip.id).any { it.title == "Взять фонарь" } }
        Phone.press(Phone.line(R.string.show))
        Phone.find(Phone.tag("ended"))
        assertEquals(1L, (link.ended as Ended.Done).what.added)
    }

    @Test fun breaking_off_is_harmless_and_the_browser_goes_on() {
        Phone.start()
        Phone.folder("Поездка", "green", "🏔️")
        connect()
        val code = Desk.invite()
        Desk.silent()
        paste(code)
        Phone.find(Phone.tag("running"))
        Phone.main { browser.show(browser.open("http://sky.example/", browser.tabs.space).tab) }
        Phone.until("a site opens meanwhile") { Phone.main { browser.page()?.title == "Карта неба" } }
        try {
            Phone.device.setOrientationLeft(); Thread.sleep(1_500)
            connect(); Phone.find(Phone.tag("running")); Phone.picture("turned-running")
        } finally { Phone.device.setOrientationNatural(); Phone.device.unfreezeRotation() }
        Phone.device.pressHome(); Thread.sleep(2_000)
        Phone.start()
        Phone.find(Phone.tag("running"))
        assertTrue(link.running!!.pairing)
        Phone.press(Phone.tag("stop-exchange"))
        failed("meet_broken_off")
        assertTrue(link.computers.isEmpty())
        assertEquals(listOf("Поездка"), names())
        // And it goes on as if nothing had been
        pair()
        assertEquals(listOf("Поездка", "Созвездия"), names())
    }

    @Test fun what_goes_wrong_is_said_in_words() {
        Phone.start()
        connect()
        Phone.reach(Phone.tag("code")); Phone.type("code", "https://example.org/FNQ1.", go = false)
        Phone.reach(Phone.tag("pair")); Phone.press(Phone.tag("pair"))
        Phone.find(Phone.tag("code-wrong"))
        assertNull(link.ended)

        val old = Desk.invite()
        Desk.invite()
        Phone.reach(Phone.tag("code")); Phone.type("code", old, go = false)
        Phone.reach(Phone.tag("pair")); Phone.press(Phone.tag("pair"))
        failed("meet_broken")
        Phone.find(Phone.line(R.string.error_meet_broken_pairing))
        assertTrue("${Desk.ends()}", Desk.ends().isNotEmpty() && Desk.ends().all { it["error"] == JsonPrimitive("meet_stranger") })

        // Nobody listens at this port of the computer
        paste(Desk.invite("10.0.2.2:9"))
        failed("meet_unreachable")
        Phone.find(Phone.line(R.string.error_meet_unreachable))
        assertTrue(link.computers.isEmpty())
        assertTrue(names().isEmpty())
    }

    @Test fun the_person_at_the_computer_decides_about_much_that_goes() {
        Phone.start()
        pair()
        val stars = Phone.fnq { it.folders() }.single()
        val cards = Phone.fnq { it.cards(stars.id) }
        assertEquals(8, cards.size)
        for (card in cards.drop(1)) Phone.fnq { it.trashCard(card.id) }

        Desk.listen("stop")
        exchange()
        failed("meet_stopped")
        assertEquals(JsonPrimitive(1), Desk.ends().last()["questions"])
        assertEquals(8, Desk.fnq.cards(stars.id).size)

        Desk.listen("keep")
        exchange()
        Phone.until("everything is back") { link.ended is Ended.Done && Phone.fnq { it.cards(stars.id) }.size == 8 }
        assertEquals(8, Desk.fnq.cards(stars.id).size)
    }

    @Test fun the_last_exchange_is_undone_here_and_the_computer_forgotten() {
        Phone.start()
        Phone.folder("Поездка", "green", "🏔️")
        pair()
        Phone.reach(Phone.tag("undo-exchange")); Phone.press(Phone.tag("undo-exchange"))
        Phone.press(Phone.tag("undo-yes"))
        Phone.until("it is undone") { link.ended is Ended.Undone }
        assertEquals(listOf("Поездка"), names())
        assertEquals(listOf("Поездка", "Созвездия"), Desk.fnq.folders().map { it.name }.sorted())

        // What was taken back does not come again by itself
        Desk.listen()
        Phone.device.pressHome(); Thread.sleep(1_000)
        TestApp.ahead += 2 * Meeting.GAP
        Phone.start(); Thread.sleep(3_000)
        assertEquals(listOf("Поездка"), names())
        assertTrue(Desk.ends().isEmpty())

        connect()
        Phone.reach(Phone.tag("forget")); Phone.press(Phone.tag("forget"))
        Phone.press(Phone.tag("forget-yes"))
        Phone.until("it is forgotten") { link.computers.isEmpty() }
        Phone.find(Phone.line(R.string.connect))
        assertEquals(listOf("Поездка"), names())
    }

    @Test fun it_exchanges_by_itself_when_the_app_is_opened() {
        Phone.start()
        pair()
        Phone.main { browser.go(Place.Home) }
        Desk.fnq.addFolder("Позже")
        Desk.listen()
        Phone.device.pressHome(); Thread.sleep(1_000)
        Phone.start(); Thread.sleep(3_000)
        assertTrue("too soon", Desk.ends().isEmpty())
        Phone.device.pressHome(); Thread.sleep(1_000)
        TestApp.ahead += 2 * Meeting.GAP
        Phone.start()
        Phone.find(Phone.tag("folder:Позже"))
        assertNull(Phone.main { browser.notice })

        // A computer that hangs up is no reason to disturb
        Desk.silent()
        Phone.device.pressHome(); Thread.sleep(1_000)
        TestApp.ahead += 2 * Meeting.GAP
        Phone.start()
        Phone.until("it is tried") { link.running?.quiet == true }
        Phone.main { browser.meeting!!.stop() }
        Phone.until("it has ended") { link.running == null }
        Thread.sleep(500)
        assertNull(Phone.main { browser.notice }); assertNull(link.ended)
    }

    @Test fun the_open_board_draws_what_has_come() {
        Phone.start()
        pair()
        val stars = Phone.fnq { it.folders() }.single()
        Phone.main { browser.go(Place.OnBoard(stars.id)) }
        Phone.canvas(); Thread.sleep(2_000)
        fun drawn() = Phone.points(Phone.find(Phone.tag("canvas")).visibleBounds)
        val before = drawn()
        Thread.sleep(1_000)
        assertEquals("the board stands still", before, drawn())
        for (card in Desk.fnq.cards(stars.id).take(4)) Desk.fnq.trashCard(card.id)
        Desk.listen()
        Phone.main { browser.meeting!!.exchange(browser.link.computers.single()) }
        Phone.until("the exchange is done and its line has gone") { link.running == null && (link.ended as? Ended.Done)?.what?.removed == 4L && Phone.main { browser.notice } == null }
        Phone.until("the board is drawn anew") { drawn() != before }
        Phone.picture("board-after-exchange")
    }

    @Test fun what_is_being_written_stays() {
        Phone.start()
        pair()
        val stars = Phone.fnq { it.folders() }.single()
        Phone.main { browser.go(Place.OnBoard(stars.id)) }
        Phone.boardAsList()
        Phone.press(By.text("Денеб"))
        Phone.type("card-body", "Пишу на телефоне", go = false)
        Desk.fnq.cards(stars.id).single { it.title == "Денеб" }.let { Desk.fnq.saveCard(it, it.title, "Изменено на компьютере") }
        Desk.listen()
        Phone.main { browser.meeting!!.exchange(browser.link.computers.single()) }
        Phone.until("the card has changed") { Phone.fnq { it.cards(stars.id) }.single { it.title == "Денеб" }.body == "Изменено на компьютере" }
        assertEquals("Пишу на телефоне", Phone.find(Phone.tag("card-body")).text)
        Phone.reach(Phone.tag("save-card")); Phone.press(Phone.tag("save-card"))
        Phone.press(Phone.tag("save-apart"))
        Phone.until("there are two cards") { Phone.fnq { it.cards(stars.id) }.filter { it.title == "Денеб" }.map { it.body }.toSet() == setOf("Изменено на компьютере", "Пишу на телефоне") }
    }
}
