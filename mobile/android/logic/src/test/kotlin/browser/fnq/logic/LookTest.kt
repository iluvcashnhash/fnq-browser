package browser.fnq.logic

import java.io.File
import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LookTest {
    private val extension = File(System.getProperty("fnq.extension")!!)

    @Test fun `every icon of the computer can be drawn`() {
        for ((name, count) in listOf("ui" to 125, "signs" to 26)) {
            val icons = extension.resolve("icons/$name.svg").inputStream().use(Icons::of)
            assertEquals(count, icons.size)
            for ((id, shapes) in icons) assertTrue("$name#$id", shapes.isNotEmpty() && shapes.all { it.path.startsWith("M", ignoreCase = true) && (it.fill || it.stroke != null) })
        }
        val star = extension.resolve("icons/ui.svg").inputStream().use(Icons::of).getValue("fnq").single()
        assertTrue(star.fill)
        assertNull(star.stroke)
    }
    @Test fun `the screens name only icons that exist`() {
        val icons = extension.resolve("icons/ui.svg").inputStream().use(Icons::of).keys
        val screens = extension.resolve("../mobile/android/app/src/main/kotlin").walk().filter { it.extension == "kt" }.joinToString("\n") { it.readText() }
        val named = Regex("""\b(?:Sign|IconBox|Do|Choice|Step)\("([a-z-]+)"|icon = "([a-z-]+)"""").findAll(screens).map { it.groupValues[1] + it.groupValues[2] }.toSet()
        assertTrue("$named", named.size > 20)
        assertEquals(emptySet<String>(), named - icons)
    }
    /** The numbers come from `lib/sky/objects.js` and `lib/sky/window.js` of the computer, for 2027-01-15, 21:00 UTC. */
    @Test fun `stars stand where the computer puts them`() {
        val view = Sky.View(1_800_046_800_000, Spot(45.0, 37.5), 390f, 844f)
        fun near(x: Float, y: Float, at: Sky.Point?) = assertTrue("$at", at != null && abs(at.x - x) < 5 && abs(at.y - y) < 5)
        near(234.6f, 489.3f, view.place(Sky.Direction(101.287, -16.716)))
        near(362.7f, 14.9f, view.place(Sky.Direction(79.172, 45.998)))
        assertNull(view.place(Sky.Direction(279.235, 38.784)))
    }
    @Test fun `the whole catalog is read`() {
        val sky = extension.resolve("lib/sky/stars.json").inputStream().use(Sky::of)
        assertEquals(88, sky.figures.size)
        assertTrue(sky.stars.size in 1_000..5_000)
        assertNotNull(sky.figures.find { it.main })
        assertEquals(Spot(45.0, -45.0), Spot.of(-180))
    }
    @Test fun `the count tells requests and nothing else`() {
        assertEquals(listOf(0, 0, 0, 7, 999, 1_200, 12_000, 1_000_000), listOf(null, "", "!", "7", "999", "1.2k", "12K", "1M").map(Blocked::numberOf))
        assertEquals(8, Blocked().badge("7").engine("https://t.example/a").engine("https://t.example/a").count)
    }
    @Test fun `tasks are read as on the computer`() {
        val body = "- [ ] Дочитать главу 3\n- [x] Готово\n* [ ] Потом 📅 2026-12-31\n- [ ] Старое 📅 2026-12-01\n- [ ] Не день 📅 2026-02-31"
        assertEquals(listOf("Дочитать главу 3", "Старое", "Не день 📅 2026-02-31"), Task.now(body, "2026-12-27").map { it.text })
        assertEquals("* [x] Потом 📅 2026-12-31", Task.of(body)[2].ticked(true))
    }
}
