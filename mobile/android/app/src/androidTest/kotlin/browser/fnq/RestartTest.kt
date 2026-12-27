package browser.fnq

import androidx.test.ext.junit.runners.AndroidJUnit4
import browser.fnq.logic.Space
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Two runs of the app with its end in between: `-e part before`, then `-e part after`. */
@RunWith(AndroidJUnit4::class)
class RestartTest {
    private fun part(name: String) = assumeTrue(TestRunner.args.getString("part") == name)

    @Test fun before() {
        part("before")
        Sites.open()
        Phone.start()
        val space = Phone.folder("Космос", "purple", "🔭")
        Phone.fnq { it.addCard(space.id, "Денеб", "") }
        for ((url, where) in listOf("http://sky.example/" to Space(), "http://mars.example/" to Space(space.id), "http://messier.example/" to Space.PRIVATE)) {
            val page = Phone.main { Phone.browser.open(url, where).also { Phone.browser.show(it.tab) } }
            Phone.until("$url is open") { Phone.main { page.title.isNotEmpty() && page.progress == null } }
        }
        Thread.sleep(2_500)
    }
    @Test fun after() {
        part("after")
        Sites.open()
        Phone.start()
        val tabs = Phone.main { Phone.browser.tabs.all }
        assertEquals(listOf("Карта неба", "Погода на Марсе"), tabs.map { it.title })
        val space = Phone.main { Phone.browser.folders.single() }
        assertEquals("Космос", space.name)
        assertEquals("Денеб", Phone.fnq { it.cards(space.id) }.single().title)
        assertTrue(Phone.main { Phone.browser.store!!.history.find() }.map { it.url }.let { "http://mars.example/" in it && "http://messier.example/" !in it })
        Phone.main { Phone.browser.show(tabs[1].id) }
        Phone.until("the tab wakes up") { Phone.main { Phone.browser.page()?.let { it.title == "Погода на Марсе" && it.progress == null } == true } }
        assertTrue(TestWeb.to("mars.example").isNotEmpty())
    }
}
