package browser.fnq.logic

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** The core of fnq: JSON of `fnq_core::api` in, `{"ok":…}` or `{"error":{"code","message"}}` out. Calls block and never throw. */
fun interface Core {
    fun ask(request: String): String
}

/** `code` is the one of `fnq_core::Error::code`, or `only_computer`. */
class CoreError(val code: String, message: String) : Exception(message)

internal val json = Json { ignoreUnknownKeys = true }

/** Asks the core and gives what stands behind `ok`. */
fun Core.call(op: String, vararg fields: Pair<String, JsonElement?>): JsonElement {
    val request = buildJsonObject {
        put("op", JsonPrimitive(op))
        for ((name, value) in fields) put(name, value ?: JsonNull)
    }
    val answer = try {
        json.parseToJsonElement(ask(request.toString())).jsonObject
    } catch (e: Exception) {
        throw CoreError("host_stopped", "the core gave no answer: ${e.message}")
    }
    answer["error"]?.let { error ->
        val fault = error.jsonObject
        throw CoreError(fault["code"]?.jsonPrimitive?.contentOrNull ?: "storage", fault["message"]?.jsonPrimitive?.contentOrNull.orEmpty())
    }
    return answer["ok"] ?: throw CoreError("host_stopped", "the core gave an empty answer")
}

fun text(value: String?): JsonElement = if (value == null) JsonNull else JsonPrimitive(value.whole())
internal fun texts(values: List<String>) = buildJsonArray { values.forEach { add(JsonPrimitive(it.whole())) } }
internal fun site(site: Site) = JsonObject(mapOf("title" to text(site.title), "url" to text(site.url)))

/** Half an emoji, left by a cut in the middle of one, is not valid text for the core. */
fun String.whole(): String {
    var good = true
    var i = 0
    while (i < length && good) {
        if (this[i].isHighSurrogate() && i + 1 < length && this[i + 1].isLowSurrogate()) i++ else if (this[i].isSurrogate()) good = false
        i++
    }
    if (good) return this
    return buildString {
        var at = 0
        while (at < this@whole.length) {
            val c = this@whole[at]
            if (c.isHighSurrogate() && at + 1 < this@whole.length && this@whole[at + 1].isLowSurrogate()) { append(c); append(this@whole[++at]) } else append(if (c.isSurrogate()) '\uFFFD' else c)
            at++
        }
    }
}
