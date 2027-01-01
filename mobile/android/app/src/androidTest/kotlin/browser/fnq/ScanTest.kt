package browser.fnq

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import browser.fnq.logic.Ended
import java.util.regex.Pattern
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** The camera of the emulator sees a room with `tools/camera/code.png` on the wall. That code leads to a computer that is not there. */
@RunWith(AndroidJUnit4::class)
class ScanTest {
    private val browser get() = Phone.browser

    @Test fun the_camera_reads_the_code_on_the_wall() {
        val mark = Phone.dress()
        Phone.start()
        Phone.main { browser.go(Place.Connect) }
        fun ask() { Phone.reach(Phone.tag("scan-code")); Phone.press(Phone.tag("scan-code")) }
        /** Android does not hear a finger on its question while it is still moving in. */
        fun answer(button: String, heard: () -> Boolean) {
            val at = By.res(Pattern.compile(".*:id/$button"))
            Phone.find(at)
            repeat(3) {
                Phone.device.findObject(at)?.click()
                for (i in 1..80) { if (heard()) return; Thread.sleep(50) }
            }
        }
        ask()
        answer("permission_deny_button") { !Phone.device.hasObject(By.res(Pattern.compile(".*:id/permission_deny_button"))) }
        Phone.reach(Phone.line(R.string.scan_refused))
        Phone.picture("$mark-8-scan-refused")
        ask()
        answer("permission_allow_foreground_only_button") { Phone.main { browser.place == Place.Scan || browser.link.ended != null } }
        // The code can be read before a picture is taken of the screen that reads it, and then there is none.
        var n = 0
        while (n < 12 && Phone.main { browser.place } == Place.Scan) Phone.picture("$mark-8-scan-${++n}", still = false)
        Phone.find(Phone.tag("error:meet_unreachable"), 60_000)
        assertTrue((Phone.main { browser.link.ended } as Ended.Failed).pairing)
        Phone.picture("$mark-8-scan-after")
    }
}
