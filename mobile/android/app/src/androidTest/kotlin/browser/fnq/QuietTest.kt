package browser.fnq

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

/** The app speaks only to sites that the person opens. */
@RunWith(AndroidJUnit4::class)
class QuietTest {
    @Test fun nothing_is_asked_that_nobody_opened() {
        Sites.open()
        TestWeb.page("sky.example/") { "<title>sky</title><link rel=dns-prefetch href=//early.example><link rel=preconnect href=//early.example><link rel=prefetch href=//early.example/next><a href=http://later.example/>later</a>" }
        Phone.start()
        Thread.sleep(20_000)
        val alone = TestWeb.asked.toList()
        Phone.open("http://sky.example/")
        Phone.until("the site is open") { Phone.main { Phone.browser.page()?.title == "sky" } }
        Thread.sleep((TestRunner.args.getString("rest") ?: "60").toLong() * 1_000)
        val all = TestWeb.asked.groupingBy { "${it.how} ${it.host}${it.path}" }.eachCount()
        Phone.note("asked", all.entries.joinToString("\n") { "${it.value} ${it.key}" })
        assertEquals("before a site was opened", emptyList<Any>(), alone)
        assertEquals("with one site open", emptySet<String>(), TestWeb.asked.map { it.host }.toSet() - "sky.example")
    }
}
