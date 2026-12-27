package browser.fnq

import androidx.test.ext.junit.runners.AndroidJUnit4
import browser.fnq.data.KeyLost
import browser.fnq.data.StorageKey
import java.io.File
import java.security.KeyStore
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class KeyTest {
    private val folder = File(Phone.context.cacheDir, "key test")
    private val file = File(folder, "key")
    private var data = false
    private fun key() = StorageKey(file, { data }, ALIAS)
    private fun forget() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.deleteEntry(ALIAS)

    @Before fun fresh() { folder.deleteRecursively(); folder.mkdirs(); forget() }
    @After fun away() { folder.deleteRecursively(); forget() }

    @Test fun the_key_is_the_same_after_a_new_start_and_its_file_does_not_show_it() {
        val first = key().open()
        data = true
        assertArrayEquals(first, key().open())
        assertEquals(32, first.size)
        assertFalse(file.readBytes().toList().windowed(8).any { it == first.toList().take(8) })
    }
    @Test fun data_without_its_key_is_not_covered_by_a_new_key() {
        data = true
        assertThrows(KeyLost::class.java) { key().open() }
        assertFalse(file.exists())
    }
    @Test fun a_key_that_does_not_open_stays_as_it_is() {
        key().open()
        val before = file.readBytes()
        file.writeBytes(before.clone().also { it[20] = (it[20] + 1).toByte() })
        assertThrows(KeyLost::class.java) { key().open() }
        file.writeBytes(before)
        forget()
        assertThrows(KeyLost::class.java) { key().open() }
        assertArrayEquals(before, file.readBytes())
    }
    private companion object { const val ALIAS = "fnq test" }
}
