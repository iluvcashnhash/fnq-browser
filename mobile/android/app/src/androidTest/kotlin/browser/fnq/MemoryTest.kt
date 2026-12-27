package browser.fnq

import androidx.test.ext.junit.runners.AndroidJUnit4
import browser.fnq.logic.Space
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Not a test of right and wrong: it measures what each way of keeping sites apart costs. `-e isolation nothing|high|everything` */
@RunWith(AndroidJUnit4::class)
class MemoryTest {
    @Test fun four_tabs_with_parts_of_other_sites() {
        for (n in 1..4) TestWeb.page("site$n.example/") { "<title>site $n</title>" + (1..3).joinToString("") { "<iframe src='http://part$it-of$n.example/'></iframe>" } + "<script>window.big=Array.from({length:2e5},(_,i)=>'row '+i)</script>" }
        for (n in 1..4) for (p in 1..3) TestWeb.page("part$p-of$n.example/") { "<p>part</p><script>window.big=Array.from({length:5e4},(_,i)=>'row '+i)</script>" }
        Phone.start()
        for (n in 1..4) { val page = Phone.main { Phone.browser.open("http://site$n.example/", Space()).also { Phone.browser.show(it.tab) } }; Phone.until("site $n is open") { Phone.main { page.title == "site $n" && page.progress == null } } }
        Thread.sleep(15_000)
        val name = Phone.context.packageName
        val processes = Phone.shell("ps -A -o PID,NAME").lines().filter { name in it }.map { it.trim().split(Regex("\\s+")) }
        val sizes = processes.map { (pid, what) -> what.removePrefix(name) to (Regex("TOTAL PSS:\\s+(\\d+)").find(Phone.shell("dumpsys meminfo $pid"))?.groupValues?.get(1)?.toInt() ?: 0) / 1024 }
        val way = TestRunner.args.getString("isolation") ?: "high"
        Phone.note("memory-$way", "$way: ${sizes.size} processes, ${sizes.sumOf { it.second }} MB\n" + sizes.joinToString("\n") { "  ${it.second} MB ${it.first.ifEmpty { "the app" }}" })
        assertTrue(sizes.isNotEmpty())
    }
}
