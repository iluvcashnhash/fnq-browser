package browser.fnq

import android.app.Application
import android.os.Build
import browser.fnq.engine.Trial
import java.io.File

open class FnqApp : Application() {
    /** Made at the first use, on the main thread, because starting the engine takes a while. */
    val browser by lazy(LazyThreadSafetyMode.NONE) { Browser(this, trial()) }
    protected open fun trial() = Trial()

    override fun onCreate() {
        super.onCreate()
        // The engine runs its pages in processes of their own, and each of them passes here too.
        if (name() == packageName) browser.start()
    }
    private fun name() = if (Build.VERSION.SDK_INT >= 28) getProcessName() else File("/proc/self/cmdline").readText().substringBefore('\u0000')
}
