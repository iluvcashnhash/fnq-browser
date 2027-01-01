package browser.fnq

import android.app.Application
import android.content.Context
import android.os.Bundle
import androidx.test.runner.AndroidJUnitRunner
import browser.fnq.engine.Trial
import org.mozilla.geckoview.GeckoRuntimeSettings

/** Starts the app with an engine that reaches nothing but [TestWeb]. */
class TestRunner : AndroidJUnitRunner() {
    override fun onCreate(given: Bundle) { args = given; super.onCreate(given) }
    override fun newApplication(loader: ClassLoader, name: String, context: Context): Application = super.newApplication(loader, TestApp::class.java.name, context)
    companion object { var args = Bundle() }
}

class TestApp : FnqApp() {
    override fun trial() = Trial(
        mapOf(
            "network.proxy.type" to 1, "network.proxy.http" to "127.0.0.1", "network.proxy.http_port" to TestWeb.port, "network.proxy.ssl" to "127.0.0.1", "network.proxy.ssl_port" to TestWeb.port,
            "network.proxy.no_proxies_on" to "", "network.proxy.allow_hijacking_localhost" to true, "network.proxy.failover_direct" to false,
        ),
        when (TestRunner.args.getString("isolation")) {
            "nothing" -> GeckoRuntimeSettings.STRATEGY_ISOLATE_NOTHING
            "everything" -> GeckoRuntimeSettings.STRATEGY_ISOLATE_EVERYTHING
            else -> Trial().isolation
        },
        console = true,
        clock = { System.currentTimeMillis() + ahead },
    )
    /** Moves the clock by which the app judges whether it is time for an exchange. */
    companion object { @Volatile var ahead = 0L }
}
