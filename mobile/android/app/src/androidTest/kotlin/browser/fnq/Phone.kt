package browser.fnq

import android.content.Context
import android.content.Intent
import android.graphics.Point
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import browser.fnq.logic.CoreError
import browser.fnq.logic.Fnq
import browser.fnq.logic.Folder
import browser.fnq.logic.Site
import browser.fnq.logic.call
import browser.fnq.logic.text
import java.io.File
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.mozilla.geckoview.GeckoView

/** The emulator in the hands of a test: what is on the screen is found and pressed as a person would do it. */
object Phone {
    val test get() = InstrumentationRegistry.getInstrumentation()
    val device: UiDevice = UiDevice.getInstance(test)
    val context: Context get() = test.targetContext.applicationContext
    val browser get() = (context as FnqApp).browser
    const val LONG = 40_000L

    fun shell(command: String): String {
        return ParcelFileDescriptor.AutoCloseInputStream(test.uiAutomation.executeShellCommand(command)).use { it.readBytes().decodeToString() }
    }
    fun <T> main(what: () -> T): T { var out: Result<T>? = null; test.runOnMainSync { out = runCatching(what) }; return out!!.getOrThrow() }
    fun until(what: String, time: Long = LONG, true_: () -> Boolean) {
        val end = System.currentTimeMillis() + time
        while (System.currentTimeMillis() < end) { if (true_()) return; Thread.sleep(100) }
        lost("failed", what)
        throw AssertionError("not in time: $what")
    }
    /** What a person would have seen at this moment, what TalkBack would have, and what the sites were asked for. */
    private fun lost(kind: String, what: String) {
        val name = "$kind-${what.replace(Regex("[^A-Za-zА-Яа-я0-9]+"), "-").trim('-').take(60)}"
        picture(name)
        runCatching { device.dumpWindowHierarchy(File(pictures, "$name.xml")) }
        note(name, TestWeb.asked.joinToString("\n") { "${it.how} ${it.host}${it.path}" })
    }

    fun start(intent: Intent = Intent(Intent.ACTION_MAIN)) {
        context.startActivity(intent.setClass(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        until("the app is open") { main { browser.store != null } && device.hasObject(By.pkg(context.packageName)) }
        until("the blocker is there") { main { browser.engine.blocker != null } }
    }
    /** The board is drawn by the engine, so that it is there is not enough: something has to be seen on it. */
    fun canvas() {
        find(tag("canvas"))
        until("something is seen on the canvas") { colours(find(tag("canvas")).visibleBounds) > 2 }
    }
    private fun colours(at: Rect) = points(at).toSet().size
    /** What is drawn in a part of the screen, every seventh point of it. */
    fun points(at: Rect): List<Int> {
        val whole = test.uiAutomation.takeScreenshot() ?: return emptyList()
        val seen = ArrayList<Int>()
        for (y in at.top until minOf(at.bottom, whole.height) step 7) for (x in at.left until minOf(at.right, whole.width) step 7) seen += whole.getPixel(x, y)
        whole.recycle()
        return seen
    }
    fun boardAsList() { canvas(); press(named(R.string.more)); press(line(R.string.as_list)); find(tag("cards")) }
    fun open(url: String) = start(Intent(Intent.ACTION_VIEW, Uri.parse(url)))

    fun tag(name: String): BySelector = By.res(name)
    fun find(what: BySelector, time: Long = LONG): UiObject2 = device.wait(Until.findObject(what), time) ?: run { lost("missing", "$what"); throw AssertionError("not on the screen: $what") }
    fun press(what: BySelector) {
        // What moves on the screen can be gone between finding and pressing.
        repeat(3) { try { find(what).click(); return } catch (_: androidx.test.uiautomator.StaleObjectException) { Thread.sleep(300) } }
        find(what).click()
    }
    /** Presses until something shows. A busy emulator can lose a finger. */
    fun press(what: BySelector, shows: BySelector) {
        repeat(3) { press(what); if (device.wait(Until.hasObject(shows), 8_000)) return }
        find(shows)
    }
    /** Scrolls to what does not fit on the screen. A keyboard that comes late takes room after the first look, so it looks again. */
    fun reach(what: BySelector) {
        repeat(4) {
            for (way in listOf(Direction.DOWN, Direction.UP)) {
                device.waitForIdle()
                if (device.hasObject(what)) return
                try { device.findObject(By.scrollable(true))?.scrollUntil(way, Until.findObject(what)) } catch (_: androidx.test.uiautomator.StaleObjectException) { }
            }
            Thread.sleep(500)
        }
        find(what)
    }
    /** Presses what may lie further down, also if something covers it between finding and pressing. */
    fun reachAndPress(what: BySelector) {
        repeat(4) { reach(what); try { device.findObject(what)?.let { it.click(); return } } catch (_: androidx.test.uiautomator.StaleObjectException) { } }
        press(what)
    }
    fun word(id: Int, vararg with: Any): String = (activity() ?: context).getString(id, *with)
    /** A key or line by its name, as TalkBack reads it. */
    fun named(id: Int, vararg with: Any): BySelector = By.desc(word(id, *with))
    fun line(id: Int, vararg with: Any): BySelector = By.text(word(id, *with))
    /**
     * Waits until the keyboard is there and stands still. It can come long after the field was pressed, and then it covers
     * what a test has just found. A phone with keys of its own shows none, so this is no mistake by itself.
     */
    private fun keyboard() {
        fun isThere() = if (Build.VERSION.SDK_INT >= 30) main { activityNow()?.window?.decorView?.rootWindowInsets?.isVisible(WindowInsets.Type.ime()) == true } else device.executeShellCommand("dumpsys input_method").contains("mInputShown=true")
        fun waits(most: Long, true_: () -> Boolean) { val end = System.currentTimeMillis() + most; while (System.currentTimeMillis() < end && !true_()) Thread.sleep(200) }
        waits(10_000, ::isThere)
        device.waitForIdle()
        var before: Rect? = null
        waits(5_000) {
            val now = try { device.findObject(By.focused(true))?.visibleBounds } catch (_: androidx.test.uiautomator.StaleObjectException) { null }
            (now != null && now == before).also { before = now }
        }
    }
    /** A field gets its words only after it was pressed: without that the key "Enter" would go elsewhere. */
    fun type(field: String, words: String, go: Boolean = true) {
        find(tag(field)); device.waitForIdle()
        if (!find(tag(field)).isFocused) press(tag(field))
        until("$field can be written in") { find(tag(field)).isFocused }
        keyboard()
        find(tag(field)).text = words
        if (!go) return
        // A busy emulator loses the key "Enter" as well. Once it was heard, the field is gone or has other words.
        val waits = By.res(field).text(words)
        find(waits); Thread.sleep(300)
        repeat(3) { device.pressEnter(); if (device.wait(Until.gone(waits), 8_000)) return }
        lost("failed", "$field did not hear Enter"); throw AssertionError("$field did not hear Enter")
    }

    private fun activityNow() = ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).firstOrNull()
    fun activity() = main { activityNow() }
    private fun engineView(from: View): GeckoView? = from as? GeckoView ?: (from as? ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { engineView(g.getChildAt(it)) } }
    /** A place on the page as a place on the screen. */
    fun onPage(x: Int, y: Int): Point = main {
        val at = IntArray(2)
        engineView(ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).first().window.decorView)!!.getLocationOnScreen(at)
        Point(at[0] + x, at[1] + y)
    }
    /** Presses long. A busy emulator can lose a finger, so without an effect it is done again. */
    fun hold(at: Point, shows: BySelector) {
        repeat(3) { device.swipe(at.x, at.y, at.x, at.y, 200); if (device.wait(Until.hasObject(shows), 8_000)) return }
        find(shows)
    }

    val pictures by lazy { File(context.getExternalFilesDir(null), "pictures").apply { mkdirs() } }
    fun picture(name: String, still: Boolean = true) { if (still) device.waitForIdle(); device.takeScreenshot(File(pictures, "$name.png")) }
    fun note(name: String, text: String) = File(pictures, "$name.txt").writeText(text)

    // Made-up data

    fun <T> fnq(how: (Fnq) -> T): T {
        var out: Result<T>? = null
        until("the core is open") { main { browser.store != null } }
        main { browser.ask({ try { Result.success(how(it)) } catch (e: CoreError) { Result.failure(e) } }) { out = it } }
        until("the core answers") { out != null }
        return out!!.getOrThrow()
    }
    fun refresh() { var done = false; main { browser.refresh { done = true } }; until("everything is read again") { done } }
    fun folder(name: String, color: String, emoji: String, cover: String = "plain", parent: String? = null): Folder {
        val made = fnq { it.addFolder(name, parent) }
        fnq { it.changeFolder(made.id, name, color) }
        val core = main { browser.store!!.core }
        core.call("folder_look", "id" to text(made.id), "look" to JsonObject(mapOf("avatar" to JsonObject(mapOf("kind" to JsonPrimitive("emoji"), "text" to JsonPrimitive(emoji))), "cover" to JsonObject(mapOf("kind" to JsonPrimitive(cover))))))
        refresh()
        return main { browser.folder(made.id)!! }
    }
    fun mark(folder: Folder, title: String, url: String) = fnq { it.addMark(folder.id, Site(title, url)) }
    /** Letters and language as `-e words ru|en` and `-e big yes` say, and the name for the pictures of it. */
    fun dress(): String {
        val words = TestRunner.args.getString("words") ?: "ru"
        val big = TestRunner.args.getString("big") == "yes"
        shell("settings put system font_scale ${if (big) "2.0" else "1.0"}")
        language(words)
        return words + if (big) "-big" else ""
    }
    fun language(tag: String) {
        if (android.os.Build.VERSION.SDK_INT < 33) return
        shell("cmd locale set-app-locales ${context.packageName} --user 0 --locales $tag")
        Thread.sleep(1_500)
    }
}
