package browser.fnq

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import browser.fnq.engine.Ask
import browser.fnq.engine.Download
import browser.fnq.engine.Page
import browser.fnq.logic.Core
import browser.fnq.logic.Space
import java.io.File
import java.util.concurrent.atomic.AtomicInteger
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** What sites get to know, and what they cannot do. */
@RunWith(AndroidJUnit4::class)
class SitesTest {
    private val browser get() = Phone.browser
    @Before fun begin() { Sites.open(); Phone.start(); TestWeb.asked.clear() }

    private fun open(url: String, space: Space): Page {
        val page = Phone.main { browser.open(url, space).also { browser.show(it.tab) } }
        Phone.until("$url has loaded") { Phone.main { page.url.isNotEmpty() && page.progress == null } }
        return page
    }
    private fun cookieSite(host: String) = TestWeb.page("$host/", listOf("Set-Cookie: who=me; Max-Age=86400")) { "<title>$host</title><script>const old=localStorage.who;localStorage.who='me';fetch('/seen?'+old)</script>" }
    private fun seen(host: String, times: Int): Pair<String?, String> {
        Phone.until("$host has looked $times times") { TestWeb.to(host).count { it.path.startsWith("/seen") } == times }
        return TestWeb.to(host).last { it.path == "/" }.headers["cookie"] to TestWeb.to(host).last { it.path.startsWith("/seen") }.path
    }

    @Test fun a_site_knows_a_person_in_one_folder_and_not_in_another() {
        cookieSite("shop.example")
        val one = Phone.folder("Работа", "blue", "💼")
        val two = Phone.folder("Дом", "green", "🏠")
        open("http://shop.example/", Space(one.id)); assertEquals(null to "/seen?undefined", seen("shop.example", 1))
        open("http://shop.example/", Space(one.id)); assertEquals("who=me" to "/seen?me", seen("shop.example", 2))
        open("http://shop.example/", Space(two.id)); assertEquals(null to "/seen?undefined", seen("shop.example", 3))
        open("http://shop.example/", Space()); assertEquals(null to "/seen?undefined", seen("shop.example", 4))
    }

    @Test fun a_private_tab_leaves_nothing_behind() {
        val host = "secret-place.example"
        cookieSite(host)
        val page = open("http://$host/", Space.PRIVATE); seen(host, 1)
        Phone.main { browser.keepNow() }
        assertTrue(Phone.main { browser.store!!.history.find("secret-place") }.isEmpty())
        Phone.main { browser.close(page.tab) }
        // The engine is told that the last private page has gone, and clears what it had in memory.
        Thread.sleep(3_000)
        open("http://$host/", Space.PRIVATE).also { assertEquals(null to "/seen?undefined", seen(host, 2)); Phone.main { browser.close(it.tab) } }
        Phone.main { browser.keepNow() }
        Thread.sleep(3_000)
        val left = Phone.context.dataDir.walk().filter { it.isFile && it.canRead() && it.length() < 200_000_000 }.filter { file -> holds(file, "secret-place") }.map { it.path }.toList()
        assertEquals(emptyList<String>(), left)
        // The same search does find a page that is not private, so it looks in the right places.
        cookieSite("public-place.example")
        open("http://public-place.example/", Space()); seen("public-place.example", 1)
        Phone.until("a usual page is kept by the engine", 90_000) { Phone.context.dataDir.walk().filter { it.isFile && it.canRead() }.any { holds(it, "public-place") } }
    }
    private fun holds(file: File, word: String): Boolean {
        val bytes = try { file.readBytes() } catch (_: java.io.IOException) { return false }
        return word in String(bytes, Charsets.ISO_8859_1) || word in String(bytes, Charsets.UTF_16LE) || word in String(bytes, Charsets.UTF_16BE)
    }

    @Test fun the_count_tells_what_was_really_blocked() {
        val page = open("http://astronomy.example/swan", Space())
        Phone.until("the shield counts") { Phone.main { page.blocked.count } >= Sites.ADS }
        Thread.sleep(2_000)
        assertEquals(Sites.ADS, Phone.main { page.blocked.count })
        assertEquals("nothing of it went out", emptyList<Any>(), TestWeb.asked.filter { "doubleclick" in it.host })
        Phone.find(By.res("shield").desc(java.util.regex.Pattern.compile(".*\\b${Sites.ADS}\\b.*")))
        // A page without anything of the kind counts nothing.
        assertEquals(0, open("http://sky.example/", Space()).let { Phone.main { it.blocked.count } })
    }

    @Test fun no_site_reaches_the_core() {
        val home = arrayOfNulls<String>(1)
        Phone.main { browser.engine.withPages { home[0] = it } }
        Phone.until("fnq's pages are there") { home[0] != null }
        val real = Phone.main { browser.engine.core!! }
        val asked = AtomicInteger()
        Phone.main { browser.engine.core = Core { asked.incrementAndGet(); real.ask(it) } }
        try {
            TestWeb.page("hostile.example/") {
                // The page has its voice before it tries anything, because a script that is refused says so at once.
                """<title>hostile</title><script>function tell(what, how) { fetch('/report?' + what + '=' + encodeURIComponent(how)); }</script><iframe id=f src="${home[0]}board.html"></iframe><script src="${home[0]}transport.js" onload="tell('script','loaded')" onerror="tell('script','no')"></script>
                <script>
                  tell('runtime', typeof browser + ',' + typeof chrome + ',' + typeof fnqTransport);
                  addEventListener('message', (e) => tell('message', JSON.stringify(e.data)));
                  fetch('${home[0]}transport.js').then((r) => r.text()).then(() => tell('fetch', 'read'), () => tell('fetch', 'no'));
                  setTimeout(() => {
                    let inside = 'no'; try { inside = document.getElementById('f').contentWindow.fnqTransport ? 'reached' : 'no'; } catch {}
                    tell('frame', inside);
                    document.getElementById('f').contentWindow.postMessage({ op: 'folder_list' }, '*');
                    let w = null; try { w = open('${home[0]}board.html?folder='); } catch {}
                    setTimeout(() => { let there = 'no'; try { there = w && w.fnqTransport ? 'reached' : 'no'; } catch {} tell('window', there); try { location.href = '${home[0]}board.html'; } catch {} setTimeout(() => tell('stays', location.host), 1500); }, 1500);
                  }, 1500);
                </script>"""
            }
            val before = asked.get()
            open("http://hostile.example/", Space())
            fun report(what: String): String {
                Phone.until("the hostile page has tried: $what") { TestWeb.to("hostile.example").any { it.path.startsWith("/report?$what=") } }
                return TestWeb.to("hostile.example").first { it.path.startsWith("/report?$what=") }.path.substringAfter('=')
            }
            assertEquals("undefined%2Cundefined%2Cundefined", report("runtime"))
            assertEquals("no", report("script"))
            assertEquals("no", report("fetch"))
            assertEquals("no", report("frame"))
            assertEquals("no", report("window"))
            assertEquals("hostile.example", report("stays"))
            assertTrue(TestWeb.to("hostile.example").none { it.path.startsWith("/report?message") })
            assertEquals("the core was not asked by the site", before, asked.get())
            assertTrue(Phone.main { browser.tabs.all }.none { it.url.startsWith("moz-extension") })

            // fnq's own page comes through the same door.
            val board = Phone.folder("Наблюдения", "cyan", "🔭")
            Phone.fnq { it.addCard(board.id, "Денеб", "") }
            val now = asked.get()
            Phone.main { browser.go(Place.OnBoard(board.id)) }
            Phone.until("fnq's own page has asked the core") { asked.get() > now }
        } finally { Phone.main { browser.engine.core = real } }
    }

    @Test fun a_page_whose_process_dies_comes_back() {
        val page = open("http://mars.example/", Space())
        Phone.until("its state is known") { Phone.main { browser.tabs[page.tab]?.state != null } }
        Phone.main { page.session.loadUri("about:crashcontent") }
        Phone.until("another page stands in for it") { Phone.main { browser.pageOf(page.tab).let { it != null && it !== page } } }
        Phone.until("it shows the site again") { Phone.main { browser.pageOf(page.tab)!!.let { it.title == "Погода на Марсе" && it.progress == null } } }
        assertEquals(page.tab, Phone.main { browser.tabs.current?.id })
    }

    @Test fun a_file_is_asked_about_and_arrives_whole() {
        TestWeb.page("day.example/") { "<title>day</title><a id=a href=/file>file</a><script>setTimeout(()=>a.click(),500)</script>" }
        Phone.main { browser.open("http://day.example/", Space()).also { browser.show(it.tab) } }
        Phone.until("the app asks") { Phone.main { (browser.asks.firstOrNull() as? Ask.Question)?.kind == Ask.Kind.DOWNLOAD } }
        assertTrue(Phone.main { browser.downloads.all.isEmpty() })
        Phone.press(Phone.tag("yes"))
        Phone.until("the file is there") { Phone.main { browser.downloads.all.firstOrNull()?.state == Download.State.DONE } }
        val file = Phone.main { browser.downloads.all.first() }
        assertEquals("Небо.bin", file.name)
        assertArrayEquals("снимок дня".toByteArray(), Phone.context.contentResolver.openInputStream(file.place!!)!!.use { it.readBytes() })
    }

    @Test fun a_question_of_a_site_gets_the_answer_of_the_person() {
        TestWeb.page("asks.example/") { "<title>asks</title><script>setTimeout(()=>fetch('/said?'+confirm('Точно?')+'&'+prompt('Имя?','')),500)</script>" }
        Phone.main { browser.open("http://asks.example/", Space()).also { browser.show(it.tab) } }
        Phone.find(By.text("Точно?"))
        Phone.press(Phone.tag("yes"))
        Phone.type("words", "Vega", go = false)
        Phone.press(Phone.tag("yes"))
        Phone.until("the site has the answer") { TestWeb.to("asks.example").any { it.path == "/said?true&Vega" } }
    }

    @Test fun a_site_that_is_not_there_is_named_and_can_be_tried_again() {
        TestWeb.answer("broken.example/") { throw java.io.IOException("cut off") }
        val page = Phone.main { browser.open("http://broken.example/", Space()).also { browser.show(it.tab) } }
        Phone.find(Phone.tag("fault"))
        assertNotNull(Phone.main { page.fault })
        assertEquals("http://broken.example/", Phone.main { page.url })
        TestWeb.page("broken.example/") { "<title>mended</title>" }
        Phone.press(Phone.line(R.string.try_again))
        Phone.until("the site opens now") { Phone.main { page.title == "mended" && page.fault == null } }
    }

    @Test fun words_are_found_on_a_page() {
        open("http://astronomy.example/swan", Space())
        Phone.press(Phone.named(R.string.more))
        Phone.press(Phone.line(R.string.find_in_page))
        Phone.type("find", "Лебед", go = false)
        Phone.find(By.res("told").text(java.util.regex.Pattern.compile("\\d / 2")))
        Phone.press(Phone.named(R.string.close))
        assertFalse(Phone.main { browser.finding })
    }
}
