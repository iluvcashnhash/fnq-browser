package browser.fnq

import browser.fnq.logic.Core
import browser.fnq.logic.Fnq
import browser.fnq.logic.call
import java.net.Socket
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** The made-up computer of `crates/fnq-phone/examples/desk_android.rs`, which runs beside the emulator, with the real core. */
object Desk {
    private val core = Core { order ->
        Socket("10.0.2.2", 47124).use { line ->
            line.soTimeout = 30_000
            line.getOutputStream().apply { write((order + "\n").toByteArray()); flush() }
            line.getInputStream().bufferedReader().readLine() ?: ""
        }
    }
    /** What lies on the computer. */
    val fnq = Fnq(core)

    /** The code of `tools/camera/code.png`. It leads to this phone itself, where nobody listens. */
    const val NOWHERE = "FNQ1.AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyBlZmdoaWprbG1ub3BxcnN0dXZ3eHl6e3x9fn-AgYKDhAdNYWRlIHVwCzEyNy4wLjAuMTox"

    fun new() { core.call("desk_new") }
    fun invite(vararg addresses: String): String =
        core.call("desk_invite", *(if (addresses.isEmpty()) emptyArray() else arrayOf("addresses" to JsonArray(addresses.map(::JsonPrimitive))))).jsonPrimitive.content
    fun listen(answer: String = "remove") { core.call("desk_listen", "answer" to JsonPrimitive(answer)) }
    fun silent() { core.call("desk_silent") }
    fun ends(): List<JsonObject> = core.call("desk_ends").jsonArray.map { it.jsonObject }
}
