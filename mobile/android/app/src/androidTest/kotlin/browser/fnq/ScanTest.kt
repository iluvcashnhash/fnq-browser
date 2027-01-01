package browser.fnq

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import browser.fnq.logic.Ended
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
        ask()
        Phone.press(By.res(java.util.regex.Pattern.compile(".*:id/permission_deny_button")))
        Phone.reach(Phone.line(R.string.scan_refused))
        Phone.picture("$mark-8-scan-refused")
        ask()
        Phone.press(By.res(java.util.regex.Pattern.compile(".*:id/permission_allow_foreground_only_button")))
        Phone.find(Phone.tag("scan"))
        // The code is read at once, so there is little time for pictures.
        for (n in 1..2) Phone.picture("$mark-8-scan-$n")
        Phone.find(Phone.tag("error:meet_unreachable"), 60_000)
        assertTrue((Phone.main { browser.link.ended } as Ended.Failed).pairing)
        Phone.picture("$mark-8-scan-after")
    }
}
