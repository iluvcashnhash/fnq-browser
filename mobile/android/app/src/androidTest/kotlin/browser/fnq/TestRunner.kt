package browser.fnq

import android.app.Application
import android.content.Context
import androidx.test.runner.AndroidJUnitRunner

/** Starts the app with an engine that reaches nothing but [TestWeb]. */
class TestRunner : AndroidJUnitRunner() {
    override fun newApplication(loader: ClassLoader, name: String, context: Context): Application = super.newApplication(loader, TestApp::class.java.name, context)
}
class TestApp : FnqApp()
