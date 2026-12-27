package browser.fnq.logic

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject

/** Who speaks to the app, as the engine tells it. A page cannot choose any of this. */
data class Asker(val extension: String, val fromSite: Boolean, val top: Boolean, val url: String)

/**
 * The only way from a page to the core. It opens for fnq's own pages alone: they lie in the app, under an address that the engine
 * makes up for this phone, and run as the page of a tab and never inside another one.
 */
class Door(private val core: Core, private val extension: String, private val home: String) {
    init { require(home.startsWith("moz-extension://") && home.endsWith("/")) { "not the address of fnq's pages" } }

    fun lets(asker: Asker) = asker.extension == extension && !asker.fromSite && asker.top && asker.url.startsWith(home)

    /** Answers in the way of the core. `null` for one who may not ask: silence tells a stranger nothing. */
    fun ask(asker: Asker, request: String): String? {
        if (!lets(asker)) return null
        val op = try { (json.parseToJsonElement(request).jsonObject["op"] as? JsonPrimitive)?.contentOrNull } catch (_: IllegalArgumentException) { null }
        return if (op != null && WHAT.any { if (it.endsWith("_")) op.startsWith(it) else op == it }) core.ask(request) else refused
    }

    companion object {
        /** What a board needs. Everything else is the business of the app itself. */
        private val WHAT = listOf("ping", "home", "search", "folder_list", "board_", "card_", "file_", "flash_", "book_list", "book_cover", "item_add_book")
        private val READS = Regex("ping|home|search|.*_list|.*_cover|file_.*|flash_.*")
        /** Whether the app's own screens may show something old after this. */
        fun changes(op: String) = !READS.matches(op)
        private val refused = JsonObject(mapOf<String, JsonElement>("error" to JsonObject(mapOf("code" to JsonPrimitive("only_computer"), "message" to JsonPrimitive("a page cannot ask for this"))))).toString()
    }
}
