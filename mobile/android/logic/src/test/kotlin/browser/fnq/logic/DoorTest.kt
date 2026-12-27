package browser.fnq.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class DoorTest {
    private var asked = 0
    private val home = "moz-extension://3f1c/"
    private val door = Door({ asked++; """{"ok":null}""" }, "pages@fnq.browser", home)
    private val own = Asker("pages@fnq.browser", fromSite = false, top = true, url = home + "board.html?folder=1")

    @Test fun `only fnq's own pages reach the core`() {
        val strangers = listOf(
            own.copy(extension = "uBlock0@raymondhill.net"), own.copy(fromSite = true), own.copy(top = false),
            own.copy(url = "https://evil.example/board.html"), own.copy(url = "moz-extension://3f1c.evil.example/board.html"),
            own.copy(url = "https://evil.example/#moz-extension://3f1c/board.html"), own.copy(url = "moz-extension://other/board.html"), own.copy(url = ""),
        )
        for (stranger in strangers) assertNull("$stranger", door.ask(stranger, """{"op":"folder_list"}"""))
        assertEquals(0, asked)
        assertEquals("""{"ok":null}""", door.ask(own, """{"op":"folder_list"}"""))
        assertEquals(1, asked)
    }
    @Test fun `a page asks only for what a board needs`() {
        for (op in listOf("export", "vault_open", "folder_delete", "replay_list", "stat_list", "home2", "")) assertTrue("only_computer" in door.ask(own, """{"op":"$op"}""")!!)
        for (bad in listOf("", "[]", "{", """{"op":{}}""", """{"op":null}""")) assertTrue("only_computer" in door.ask(own, bad)!!)
        assertEquals(0, asked)
        for (op in listOf("home", "card_list", "card_save", "board_list", "file_get", "search", "flash_list")) assertTrue("ok" in door.ask(own, """{"op":"$op"}""")!!)
    }
    @Test fun `the app looks again after a page has changed something`() {
        for (op in listOf("card_save", "card_create", "card_arrange", "card_erase", "board_create", "board_delete", "item_add_book")) assertTrue(op, Door.changes(op))
        for (op in listOf("card_list", "board_list", "folder_list", "search", "file_put", "flash_seen", "book_cover")) assertTrue(op, !Door.changes(op))
    }
    @Test fun `the pages have an address of the engine`() {
        assertThrows(IllegalArgumentException::class.java) { Door({ "" }, "x", "https://a.example/") }
    }
}
