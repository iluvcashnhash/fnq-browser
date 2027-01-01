package browser.fnq

import android.view.accessibility.AccessibilityNodeInfo
import android.graphics.Rect
import androidx.test.ext.junit.runners.AndroidJUnit4
import browser.fnq.logic.Space
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

/** For TalkBack and for thumbs: everything that can be pressed has a name and is large enough. */
@RunWith(AndroidJUnit4::class)
class AccessTest {
    private val wrong = mutableListOf<String>()
    private var seen = 0

    private fun name(node: AccessibilityNodeInfo): String = listOfNotNull(node.contentDescription, node.text, if (android.os.Build.VERSION.SDK_INT >= 26) node.hintText else null).joinToString(" ").ifBlank {
        (0 until node.childCount).mapNotNull { node.getChild(it) }.filter { !it.isClickable }.joinToString(" ") { name(it) }.trim()
    }
    private fun walk(node: AccessibilityNodeInfo, screen: String) {
        if (node.className?.contains("GeckoView") == true) return
        if (node.isVisibleToUser && (node.isClickable || node.isEditable)) {
            seen++
            val box = Rect().also(node::getBoundsInScreen)
            val dp = Phone.context.resources.displayMetrics.density
            val what = "$screen: ${node.viewIdResourceName ?: "-"} \"${name(node)}\" ${(box.width() / dp).toInt()}×${(box.height() / dp).toInt()}"
            if (name(node).isBlank()) wrong += "no name, $what"
            // What a list has scrolled half away is smaller than it is.
            val cut = box.bottom >= Phone.device.displayHeight - 1 || node.parent?.isScrollable == true
            if (!cut && (box.width() < 47 * dp && node.viewIdResourceName != null || box.height() < 47 * dp) && box.height() > 0) wrong += "too small, $what"
        }
        for (i in 0 until node.childCount) node.getChild(i)?.let { walk(it, screen) }
    }
    private fun look(screen: String) { Thread.sleep(900); Phone.device.waitForIdle(); Phone.test.uiAutomation.windows.mapNotNull { it.root }.filter { it.packageName == Phone.context.packageName }.forEach { walk(it, screen) } }

    @Test fun every_control_has_a_name_and_room() {
        Phone.test.uiAutomation.serviceInfo = Phone.test.uiAutomation.serviceInfo.apply { flags = flags or android.accessibilityservice.AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS or android.accessibilityservice.AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS }
        Sites.open()
        Phone.start()
        val browser = Phone.browser
        val space = Phone.folder("Космос", "purple", "🔭", "tint")
        Phone.mark(space, "Снимок дня", "https://day.example/")
        Phone.fnq { it.addCard(space.id, "Денеб", "200 000 Солнц") }
        Phone.refresh()
        fun go(to: Place, screen: String) { Phone.main { browser.goTo(Space(space.id)); browser.go(to) }; look(screen) }
        go(Place.Home, "home")
        Phone.main { browser.show(browser.open("http://sky.example/", Space(space.id)).tab) }
        Phone.until("the site is open") { Phone.main { browser.page()?.title == "Карта неба" } }
        look("page")
        Phone.press(Phone.named(R.string.more)); look("more"); Phone.device.pressBack()
        Phone.press(Phone.tag("shield")); look("shield"); Phone.device.pressBack()
        go(Place.Tabs, "tabs"); go(Place.InFolder(space.id), "folder"); go(Place.OnBoard(space.id, asList = true), "board"); go(Place.History, "history"); go(Place.Downloads, "downloads"); go(Place.Connect, "connect")
        Desk.new()
        val code = Desk.invite()
        Phone.main { browser.pair(code) }
        Phone.until("it is paired") { Phone.main { browser.link.computers.size == 1 && browser.link.running == null } }
        look("connected")
        Phone.reach(Phone.tag("undo-exchange")); look("connected, below")
        Phone.press(Phone.tag("undo-exchange")); look("undo an exchange"); Phone.device.pressBack()
        go(Place.Home, "home again")
        Phone.press(Phone.tag("address")); look("address")
        Phone.note("access", "$seen controls\n" + wrong.joinToString("\n"))
        assertEquals(emptyList<String>(), wrong)
        check(seen > 60) { "only $seen controls were seen" }
    }
}
