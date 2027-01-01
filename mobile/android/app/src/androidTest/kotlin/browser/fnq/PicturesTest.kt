package browser.fnq

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import browser.fnq.logic.Folder
import browser.fnq.logic.Site
import browser.fnq.logic.Source
import browser.fnq.logic.Space
import org.junit.Test
import org.junit.runner.RunWith

/** A picture of every screen, with the data of the mockup, for eyes to compare. `-e words ru|en` and `-e big yes`. */
@RunWith(AndroidJUnit4::class)
class PicturesTest {
    private val browser get() = Phone.browser
    private lateinit var space: Folder
    private lateinit var board: String

    private fun open(url: String, where: Space) {
        val page = Phone.main { browser.open(url, where).also { browser.show(it.tab) } }
        Phone.until("$url is open") { Phone.main { page.title.isNotEmpty() && page.progress == null && page.drawn > 0 } }
        Thread.sleep(600)
    }
    private fun data() {
        val study = Phone.folder("Математика", "blue", "📐")
        space = Phone.folder("Космос", "purple", "🔭", "tint")
        val trip = Phone.folder("Поездка", "green", "🏔️")
        val food = Phone.folder("Рецепты", "orange", "🍳")
        for (n in 1..12) Phone.mark(study, "Задача $n", "https://math$n.example/")
        for (n in 1..18) Phone.mark(food, "Рецепт $n", "https://food$n.example/")
        Phone.mark(space, "Снимок дня", "https://day.example/")
        Phone.mark(space, "Где сейчас станция", "https://station.example/")
        Phone.fnq { it.addSite(space.id, Site("Каталог Мессье", "https://messier.example/")) }
        board = Phone.fnq { it.addBoard("Наблюдения", space.id) }.id
        Phone.fnq { it.addCard(board, "Лебедь", "Ось совпадает с Млечным Путём", Source("http://astronomy.example/swan", Sites.SWAN, "")) }
        Phone.fnq { it.addCard(board, "Денеб", "200 000 Солнц. Проверить по каталогу") }
        Phone.fnq { it.addCard(board, "Когда смотреть", "Август, после 23:00, лицом на восток") }
        Phone.fnq { it.addCard(space.id, "Мысль", "Взять бинокль") }
        val home = Phone.word(R.string.home_board) to Phone.word(R.string.tasks)
        Phone.fnq { val card = it.home(home.first, home.second); it.saveCard(card, card.title, "- [ ] Дочитать главу 3") }
        Phone.refresh()
    }

    /** Connecting, an exchange that runs, its end, and the computer that is known from then on. */
    private fun computer(mark: String) {
        fun seen(what: String) { Thread.sleep(700); Phone.picture("$mark-8-connect$what") }
        Desk.new()
        Phone.main { browser.go(Place.Connect) }; Phone.find(Phone.tag("connect")); seen("")
        Phone.reach(Phone.tag("code")); seen("-code")
        Phone.reach(Phone.tag("unaudited")); seen("-end")
        Phone.main { browser.pair(Desk.NOWHERE) }; Phone.find(Phone.tag("error:meet_unreachable")); seen("-unreachable")
        val code = Desk.invite()
        Desk.silent()
        Phone.main { browser.pair(code) }; Phone.find(Phone.tag("running")); seen("-running")
        Phone.main { browser.meeting!!.stop() }; Phone.find(Phone.tag("error:meet_broken_off")); seen("-broken-off")
        val good = Desk.invite()
        Phone.main { browser.pair(good) }; Phone.until("it is paired") { Phone.main { browser.link.computers.size == 1 && browser.link.running == null } }; seen("-done")
        Phone.reach(Phone.tag("undo-exchange")); seen("-known")
        Phone.press(Phone.tag("undo-exchange")); Phone.find(Phone.tag("sheet")); seen("-undo")
        Phone.device.pressBack()
        Phone.reach(Phone.tag("forget")); Phone.press(Phone.tag("forget")); Phone.find(Phone.tag("sheet")); seen("-forget")
        Phone.device.pressBack()
    }

    @Test fun every_screen() {
        val mark = Phone.dress()
        Sites.open()
        Phone.start()
        data()

        Phone.main { browser.go(Place.Home) }
        Phone.find(Phone.tag("home")); Thread.sleep(1_000)
        Phone.picture("$mark-1-home")

        for (host in listOf("sky", "mars", "messier", "tubes")) { open("http://$host.example/", Space(space.id)); Phone.main { browser.showTabs() }; Phone.find(Phone.tag("tabs")) }
        TestWeb.asked.clear()
        open("http://astronomy.example/swan", Space(space.id))
        Phone.until("the shield counts") { Phone.main { browser.page()!!.blocked.count } == Sites.ADS }
        val (x, y) = Sites.where("astronomy.example")
        Phone.hold(Phone.onPage(x, y))
        Phone.find(Phone.tag("selection"))
        Phone.picture("$mark-2-page")
        Phone.press(Phone.named(R.string.to_board))
        Phone.find(Phone.tag("notice"))
        Phone.picture("$mark-2-page-noted")
        Phone.press(Phone.named(R.string.more)); Phone.find(Phone.tag("sheet")); Thread.sleep(700)
        Phone.picture("$mark-3-more")
        Phone.device.pressBack()
        Phone.press(Phone.tag("shield")); Phone.find(Phone.tag("sheet")); Thread.sleep(700)
        Phone.picture("$mark-3-shield")
        Phone.device.pressBack()

        Phone.main { browser.showTabs() }
        Phone.find(Phone.tag("tabs")); Thread.sleep(1_000)
        Phone.picture("$mark-4-tabs")
        Phone.press(Phone.named(R.string.private_tabs)); Thread.sleep(500)
        Phone.picture("$mark-4-tabs-private")
        Phone.press(Phone.named(R.string.leave_private))

        Phone.main { browser.goTo(Space(space.id)); browser.go(Place.InFolder(space.id)) }
        Phone.find(Phone.tag("folder")); Thread.sleep(500)
        Phone.picture("$mark-5-folder")

        Phone.main { browser.go(Place.OnBoard(board)) }
        Phone.find(Phone.tag("board"))
        Phone.until("the canvas is drawn") { Phone.main { (browser.canvas?.drawn ?: 0) > 0 } }
        Phone.canvas()
        Thread.sleep(1_500)
        Phone.picture("$mark-6-board")
        Phone.boardAsList(); Phone.find(By.text("Денеб"))
        Phone.picture("$mark-6-board-list")
        Phone.press(By.text("Денеб")); Phone.find(Phone.tag("sheet")); Thread.sleep(700)
        Phone.picture("$mark-6-card")
        Phone.main { browser.editing = null }

        Phone.main { browser.go(Place.History) }; Phone.find(Phone.tag("history")); Thread.sleep(700)
        Phone.picture("$mark-7-history")
        Phone.main { browser.go(Place.Downloads) }; Phone.find(Phone.tag("downloads"))
        Phone.picture("$mark-7-downloads")
        computer(mark)
        Phone.main { browser.go(Place.Home) }
        Phone.press(Phone.tag("address")); Phone.type("type", "Марс", go = false); Thread.sleep(1_000)
        Phone.picture("$mark-9-address")
    }
}
