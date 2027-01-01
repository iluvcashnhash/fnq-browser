package browser.fnq.madeup

import browser.fnq.logic.Core
import browser.fnq.logic.CoreError
import browser.fnq.logic.Fnq
import browser.fnq.logic.Site
import browser.fnq.logic.Source
import browser.fnq.logic.Task
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** What the screens ask, against an answerer that is as strict as the core. */
open class FnqTest {
    protected open fun core(): Core = MadeUpCore()
    private val fnq = Fnq(core())
    private fun refused(code: String, what: () -> Unit) = assertEquals(code, assertThrows(CoreError::class.java, what).code)

    @Test fun `folders come in their order and all of them`() {
        val names = listOf("Космос", "Поездка", "Рецепты", "Музыка", "Работа")
        names.forEach { fnq.addFolder(it) }
        assertEquals(names, fnq.folders().map { it.name })
    }
    @Test fun `a folder can lie in another one`() {
        val outer = fnq.addFolder("Учёба")
        assertEquals(outer.id, fnq.addFolder("Космос", outer.id).parent)
    }
    @Test fun `a site is saved once and can be put back`() {
        val folder = fnq.addFolder("Космос").id
        val site = Site("Карта неба", "https://sky.example/")
        fnq.addSite(folder, site)
        val item = fnq.addSite(folder, site).items.single()
        assertEquals("site", item.target.kind)
        fnq.removeItem(folder, item.id)
        assertTrue(fnq.folders().single().items.isEmpty())
        fnq.restoreItem(folder, item.id)
        assertEquals(item, fnq.folders().single().items.single())
    }
    @Test fun `only addresses of the web are saved`() {
        val folder = fnq.addFolder("Космос").id
        refused("invalid") { fnq.addSite(folder, Site("x", "javascript:alert(1)")) }
        refused("invalid") { fnq.addMark(folder, Site("x", "file:///etc/hosts")) }
    }
    @Test fun `a bookmark that is there already is not added again`() {
        val folder = fnq.addFolder("Космос").id
        assertTrue(fnq.addMark(folder, Site("Снимок дня", "https://day.example/")))
        assertFalse(fnq.addMark(folder, Site("Снимок дня", "https://day.example/")))
        assertEquals("Снимок дня", fnq.shelf(folder).single().title)
    }
    @Test fun `selected text goes to the board with its source and is found there`() {
        val folder = fnq.addFolder("Космос").id
        val source = Source("https://astronomy.example/swan", "Лебедь", "Денеб светит сильнее Солнца")
        val card = fnq.addCard(folder, "", "Денеб светит сильнее Солнца", source)
        assertEquals(source, fnq.cards(folder).single().source)
        assertEquals(card.id, fnq.search("денеб").single().id)
        assertEquals(1, fnq.boards().counts[folder])
    }
    @Test fun `new cards do not lie on each other`() {
        val cards = (1..4).map { fnq.addCard(null, "$it", "") }
        assertEquals(4, cards.map { it.y }.toSet().size)
    }
    @Test fun `a card that was changed elsewhere is not overwritten`() {
        val old = fnq.addCard(null, "Денеб", "первая")
        fnq.saveCard(old, "Денеб", "вторая")
        refused("conflict") { fnq.saveCard(old, "Денеб", "третья") }
        assertEquals("вторая", fnq.cards(null).single().body)
    }
    @Test fun `a task is ticked off in its own line`() {
        val card = fnq.home("Главная", "Задачи")
        fnq.saveCard(card, card.title, "- [ ] Дочитать главу 3\nпросто строка\n- [ ] Купить чай 📅 2030-01-01")
        fun now() = Task.now(fnq.home("Главная", "Задачи").body, "2026-12-27")
        fnq.tick("Главная", "Задачи", now().single(), true)
        assertTrue(now().isEmpty())
        assertTrue("просто строка" in fnq.home("Главная", "Задачи").body)
    }
    @Test fun `half an emoji does not reach the core`() {
        assertEquals("\uFFFD", fnq.addCard(null, "", "🔭".take(1)).body)
    }
    @Test fun `no answer and a wrong answer are errors with a code`() {
        for (bad in listOf("", "[]", "{}", """{"error":{}}""")) assertThrows(CoreError::class.java) { Fnq { bad }.folders() }
        refused("host_stopped") { Fnq { throw IllegalStateException("gone") }.folders() }
    }
}

class MadeUpCoreTest {
    @Test fun `it is as strict as the core`() {
        val core = MadeUpCore()
        assertTrue("error" in core.ask("""{"op":"folder_create","name":"a","parent":null,"colour":"red"}"""))
        assertTrue("error" in core.ask("nonsense"))
        assertTrue("only_computer" in core.ask("""{"op":"export"}"""))
    }
    @Test fun `it keeps what was saved`() {
        var kept: String? = null
        val fnq = Fnq(MadeUpCore(save = { kept = it }))
        fnq.addCard(fnq.addFolder("Космос").id, "Денеб", "")
        val again = Fnq(MadeUpCore(kept))
        assertEquals("Денеб", again.cards(again.folders().single().id).single().title)
    }
}
