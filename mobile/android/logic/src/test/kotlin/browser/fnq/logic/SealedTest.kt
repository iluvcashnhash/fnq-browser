package browser.fnq.logic

import java.io.File
import java.security.GeneralSecurityException
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class SealedTest {
    @get:Rule val folder = TemporaryFolder()
    private val key = ByteArray(32) { it.toByte() }
    private val secret = "Денеб".toByteArray()
    private fun file(name: String = "x") = File(folder.root, name)

    @Test fun `a file comes back and shows nothing`() {
        val sealed = SealedFile(file(), key, "tabs")
        assertNull(sealed.read())
        sealed.write(secret)
        assertArrayEquals(secret, SealedFile(file(), key, "tabs").read())
        assertFalse(String(file().readBytes(), Charsets.ISO_8859_1).contains(String(secret, Charsets.ISO_8859_1)))
        assertEquals(1, folder.root.list()?.size)
    }
    @Test fun `any changed byte is noticed`() {
        SealedFile(file(), key, "tabs").write(secret)
        val good = file().readBytes()
        for (i in good.indices) {
            file().writeBytes(good.clone().also { it[i] = (it[i] + 1).toByte() })
            assertThrows(GeneralSecurityException::class.java) { SealedFile(file(), key, "tabs").read() }
        }
    }
    @Test fun `another key and another purpose do not open it`() {
        SealedFile(file(), key, "tabs").write(secret)
        assertThrows(GeneralSecurityException::class.java) { SealedFile(file(), key, "history").read() }
        assertThrows(GeneralSecurityException::class.java) { SealedFile(file(), ByteArray(32), "tabs").read() }
    }
    @Test fun `a line that was cut off does not harm the others`() {
        val log = SealedLog(file(), key, "history")
        listOf("a", "b", "c").forEach { log.add(it.toByteArray()) }
        file().writeBytes(file().readBytes().dropLast(3).toByteArray())
        assertEquals(listOf("a", "b"), SealedLog(file(), key, "history").read().map { it.decodeToString() })
        log.add("d".toByteArray())
        assertEquals(listOf("a", "b", "d"), log.read().map { it.decodeToString() })
    }
    @Test fun `history finds by every word, newest first, and each address once`() {
        val history = History(SealedLog(file(), key, "history"))
        val hour = 3_600_000L
        history.visit("https://a.example/", "Ёлка и звёзды", 1)
        history.visit("https://b.example/", "Звезды", hour)
        history.visit("https://a.example/", "Елка и звезды", 2 * hour)
        assertEquals(listOf("https://a.example/", "https://b.example/"), history.find("звёзды").map { it.url })
        assertEquals(1, history.find("ёлка a.example").size)
        assertNull(history.visit("moz-extension://1/board.html", "", 5))
        assertEquals(listOf(true, false), history.knows(listOf("https://b.example/", "https://c.example/")))
    }
    @Test fun `history survives a new start and forgets for good`() {
        val history = History(SealedLog(file(), key, "history"))
        history.name(history.visit("https://a.example/", "", 1)!!, "Лебедь")
        history.visit("https://b.example/", "Банк", 5_000_000)
        assertEquals("Лебедь", History(SealedLog(file(), key, "history")).find("лебедь").single().title)
        history.forget("https://a.example/")
        history.forgetSince(5_000_000)
        assertTrue(History(SealedLog(file(), key, "history")).find().isEmpty())
        assertEquals(0, file().length())
    }
    @Test fun `history has an end`() {
        val log = SealedLog(file(), key, "history")
        History(log).apply { repeat(12) { visit("https://$it.example/", "", it.toLong()) } }
        assertEquals("https://11.example/", History(log, max = 5).find().first().url)
        assertEquals(5, History(log).find().size)
    }
}
