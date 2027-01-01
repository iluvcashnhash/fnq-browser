package browser.fnq

import android.content.Intent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import browser.fnq.logic.Source
import browser.fnq.logic.Space
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** The list of tasks from the design, done with a finger on the screen. */
@RunWith(AndroidJUnit4::class)
class TasksTest {
    @Before fun sites() = Sites.open()

    @Test fun open_save_select_and_find_it_on_the_board() {
        Phone.start()
        val space = Phone.folder("Космос", "purple", "🔭", "tint")

        // Open a site from the address field
        Phone.press(Phone.tag("address"))
        Phone.type("type", "http://astronomy.example/swan")
        Phone.find(Phone.tag("web"))
        Phone.until("the title of the article is known") { Phone.main { Phone.browser.page()?.title == Sites.SWAN } }

        // Save it in a folder
        Phone.press(Phone.named(R.string.more))
        Phone.press(Phone.line(R.string.save_in_folder))
        Phone.press(Phone.tag("pick:Космос"))
        Phone.until("the bookmark is kept") { Phone.fnq { it.shelf(space.id) }.isNotEmpty() }
        val mark = Phone.fnq { it.shelf(space.id) }.single()
        assertEquals("http://astronomy.example/swan" to Sites.SWAN, mark.what?.url to mark.title)

        // The tab goes there too
        Phone.press(Phone.named(R.string.more))
        Phone.press(Phone.line(R.string.move_tab))
        TestWeb.asked.clear()
        Phone.press(Phone.tag("pick:Космос"))
        Phone.until("the tab is in the folder") { Phone.main { Phone.browser.page()?.space == Space(space.id) && Phone.browser.page()?.title == Sites.SWAN } }

        // Select text, "to the board"
        val (x, y) = Sites.where("astronomy.example")
        Phone.hold(Phone.onPage(x, y), Phone.tag("selection"))
        Phone.press(Phone.named(R.string.to_board))
        Phone.until("the card is kept") { Phone.fnq { it.cards(space.id) }.isNotEmpty() }
        val card = Phone.fnq { it.cards(space.id) }.single()
        assertEquals(Source("http://astronomy.example/swan", Sites.SWAN, Sites.QUOTE), card.source)

        // Find it on the board
        Phone.press(Phone.named(R.string.board))
        Phone.find(Phone.tag("board"))
        Phone.boardAsList()
        Phone.find(By.text(Sites.QUOTE))

        // And from the address field
        Phone.press(Phone.named(R.string.home))
        Phone.press(Phone.tag("address"))
        Phone.type("type", "двести тысяч", go = false)
        Phone.find(By.text(Sites.SWAN))
    }

    @Test fun a_note_is_written_changed_and_thrown_away() {
        Phone.start()
        Phone.press(Phone.named(R.string.home))
        Phone.press(Phone.named(R.string.board))
        Phone.boardAsList()
        Phone.type("new-note", "Купить карту неба", go = false)
        Phone.press(Phone.named(R.string.save))
        // Until the note is kept, its words are still in the field, and a press on them would go there.
        Phone.until("the field is empty again") { Phone.find(Phone.tag("new-note")).text != "Купить карту неба" }
        Phone.press(By.text("Купить карту неба"), shows = Phone.tag("card-body"))
        Phone.type("card-body", "До августа", go = false)
        Phone.press(Phone.tag("save-card"))
        Phone.find(By.text("До августа"))
        val card = Phone.fnq { it.cards(null) }.single { it.title == "Купить карту неба" }
        assertEquals("До августа", card.body)
        Phone.press(By.text("До августа"))
        Phone.press(Phone.line(R.string.to_trash))
        Phone.until("the card is gone") { Phone.fnq { it.cards(null) }.none { it.id == card.id } }
        Phone.press(Phone.line(R.string.undo))
        Phone.until("the card is back") { Phone.fnq { it.cards(null) }.any { it.id == card.id } }
    }

    @Test fun other_apps_open_only_the_web() {
        Phone.start()
        for (bad in listOf("javascript:alert(1)", "file:///data/data/browser.fnq.FnQ/no_backup/key", "about:config", "content://x/y")) {
            val before = Phone.main { Phone.browser.tabs.all.size }
            Phone.start(Intent(Intent.ACTION_VIEW).setData(android.net.Uri.parse(bad)))
            Thread.sleep(400)
            assertEquals(bad, before, Phone.main { Phone.browser.tabs.all.size })
        }
        Phone.open("http://sky.example/")
        Phone.until("the site is open") { Phone.main { Phone.browser.page()?.title == "Карта неба" } }
    }

    @Test fun a_link_and_a_text_shared_by_another_app_arrive() {
        Phone.start()
        val space = Phone.folder("Поездка", "green", "🏔️")
        fun share(text: String, subject: String?) = Phone.context.startActivity(Intent(Phone.context, ShareActivity::class.java).setAction(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text).putExtra(Intent.EXTRA_SUBJECT, subject).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        share("http://sky.example/", "Карта неба")
        Phone.press(Phone.tag("pick:Поездка"))
        Phone.until("the link is in the folder") { Phone.fnq { it.shelf(space.id) }.any { it.title == "Карта неба" } }
        share("Взять бинокль", null)
        Phone.press(Phone.tag("pick-shared"))
        Phone.until("the text is on the board") { Phone.fnq { it.cards(null) }.any { it.title == "Взять бинокль" } }
    }

    @Test fun a_folder_finds_and_adds() {
        Phone.start()
        val space = Phone.folder("Рецепты", "orange", "🍳")
        Phone.press(Phone.named(R.string.home))
        Phone.press(Phone.tag("folder:Рецепты"))
        Phone.type("folder-field", "tubes.example/")
        Phone.until("the address is a bookmark") { Phone.fnq { it.shelf(space.id) }.any { it.what?.url == "https://tubes.example/" } }
        Phone.type("folder-field", "Соль и перец", go = false)
        Phone.press(Phone.line(R.string.write_thought))
        Phone.until("the thought is on the board") { Phone.fnq { it.cards(space.id) }.any { it.title == "Соль и перец" } }
        Phone.type("folder-field", "нет такого", go = false)
        Phone.until("the bookmark does not fit") { Phone.device.findObject(By.text("tubes.example")) == null }
    }

    @Test fun a_closed_tab_comes_back() {
        Phone.open("http://mars.example/")
        Phone.until("the site is open") { Phone.main { Phone.browser.page()?.title == "Погода на Марсе" } }
        val id = Phone.main { Phone.browser.tabs.current!!.id }
        Phone.press(By.desc(java.util.regex.Pattern.compile("(Вкладки|Tabs): \\d+")))
        Phone.press(Phone.named(R.string.close_named, "Погода на Марсе"))
        assertNull(Phone.main { Phone.browser.tabs[id] })
        Phone.press(Phone.line(R.string.undo))
        Phone.press(By.text("Погода на Марсе"))
        Phone.until("the page is there again") { Phone.main { Phone.browser.page()?.let { it.tab == id && it.title == "Погода на Марсе" } == true } }
        assertTrue(Phone.device.hasObject(Phone.tag("web")))
    }
}
