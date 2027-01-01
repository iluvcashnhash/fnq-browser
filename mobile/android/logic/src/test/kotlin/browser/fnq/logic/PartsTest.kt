package browser.fnq.logic

import java.io.File
import java.util.Base64
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class PartsTest {
    @get:Rule val folder = TemporaryFolder()
    private fun left() = folder.root.walk().filter(File::isFile).count()
    private fun text(size: Int) = Base64.getEncoder().encodeToString(ByteArray(size) { it.toByte() })

    @Test fun `parts become the file they were`() {
        val all = text(3000)
        val parts = Parts(folder.root)
        assertNull(parts.add("a", all.substring(0, 1024), false))
        assertNull(parts.add("a", all.substring(1024, 2048), false))
        assertArrayEquals(ByteArray(3000) { it.toByte() }, parts.add("a", all.substring(2048), true)!!.readBytes())
    }
    @Test fun `a file that broke off goes when the next one comes`() {
        val parts = Parts(folder.root)
        parts.add("a", text(30), false)
        assertEquals(6, parts.add("b", text(6), true)!!.length())
        assertEquals(1, left())
    }
    @Test fun `what is too large or no Base64 is refused and leaves nothing`() {
        val parts = Parts(folder.root, most = 100)
        parts.add("a", text(90), false)
        assertEquals("phone_large", assertThrows(CoreError::class.java) { parts.add("a", text(12), false) }.code)
        assertEquals("invalid", assertThrows(CoreError::class.java) { parts.add("a", text(3), true) }.code)
        assertEquals("invalid", assertThrows(CoreError::class.java) { parts.add("b", "***", true) }.code)
        assertEquals("invalid", assertThrows(CoreError::class.java) { parts.add("", text(3), true) }.code)
        assertEquals(0, left())
    }
}
