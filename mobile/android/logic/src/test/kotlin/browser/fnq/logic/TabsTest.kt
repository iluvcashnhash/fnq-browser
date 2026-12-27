package browser.fnq.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class TabsTest {
    private val space = Space("космос")
    private fun tab(id: String, where: Space = space) = Tab(id, where, "https://$id.example/", id)
    private val three = Tabs().open(tab("a")).open(tab("b")).open(tab("c")).select("a", 1).select("b", 2)

    @Test fun `every space has the tab that was looked at last`() {
        assertEquals("b", three.current?.id)
        val more = three.open(tab("d", Space())).select("d", 3)
        assertEquals("d", more.current?.id)
        assertEquals("b", more.go(space).current?.id)
    }
    @Test fun `a clock that goes back does not mix up the order`() = assertEquals("c", three.select("c", -50).current?.id)
    @Test fun `a tab from a link comes next to its page`() = assertEquals(listOf("a", "x", "b", "c"), three.open(tab("x"), beside = "a").all.map { it.id })
    @Test fun `a tab closed by mistake comes back to its place`() {
        val closed = three.close("b")
        assertEquals("a", closed.current?.id)
        assertEquals(three.all, closed.undo().all)
        assertFalse(closed.undo().canUndo)
        assertEquals(closed.all, closed.close("nobody").all)
    }
    @Test fun `private tabs are never written down and never come back`() {
        val private = three.open(tab("secret", Space.PRIVATE)).select("secret", 9)
        assertFalse("secret" in private.keep())
        assertFalse("true" in private.keep())
        assertEquals(three.all, Tabs.from(private.keep()).all)
        assertFalse(private.close("secret").canUndo)
        assertThrows(IllegalArgumentException::class.java) { Space("космос", private = true) }
    }
    @Test fun `what was kept comes back`() {
        val back = Tabs.from(three.change("a") { it.copy(state = "{}") }.keep())
        assertEquals("b", back.current?.id)
        assertEquals("{}", back["a"]?.state)
        for (bad in listOf(null, "", "{", """{"tabs":3}""")) assertNull(Tabs.from(bad).current)
    }
    @Test fun `tabs of a deleted folder stay`() {
        val left = three.close("c").keepIn(setOf("другая"))
        assertEquals(setOf(Space()), left.all.map { it.space }.toSet())
        assertEquals("b", left.current?.id)
        assertEquals(Space(), left.undo().all.last().space)
    }
    @Test fun `the row of spaces has ends`() {
        val row = listOf(Space(), Space("a"), Space("b"))
        assertEquals(Space("a"), Tabs.beside(row, Space(), 1))
        assertEquals(Space(), Tabs.beside(row, Space(), -1))
        assertEquals(Space("b"), Tabs.beside(row, Space("b"), 1))
    }
    @Test fun `sites in two folders have different storage`() {
        assertEquals("fnq-a", Space("a").context)
        assertNull(Space().context)
        assertNull(Space.PRIVATE.context)
    }
}
