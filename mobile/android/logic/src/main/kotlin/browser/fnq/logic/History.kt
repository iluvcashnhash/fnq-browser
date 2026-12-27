package browser.fnq.logic

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException

@Serializable
data class Visit(@SerialName("w") val time: Long, @SerialName("u") val url: String, @SerialName("t") val title: String = "")

/** Pages that were open, the newest first. Private pages are never told to it. */
class History(private val log: SealedLog, private val max: Int = 20_000) {
    private val visits = LinkedHashMap<Long, Visit>()
    init {
        for (line in log.read()) {
            val visit = try { json.decodeFromString(Visit.serializer(), line.decodeToString()) } catch (_: SerializationException) { continue }
            visits[visit.time] = visit // a later line about the same visit brings its title
        }
        if (visits.size > max) { visits.keys.take(visits.size - max).forEach(visits::remove); save() }
    }

    @Synchronized
    fun visit(url: String, title: String, now: Long): Visit? {
        if (!Address.isWeb(url)) return null
        val last = visits.values.lastOrNull()
        // The same page again, for example loaded anew, is one visit.
        if (last != null && last.url == url && now - last.time < HALF_HOUR) return last.also { if (title.isNotEmpty()) name(it, title) }
        var time = now
        while (time in visits) time++
        return Visit(time, url, title).also(::put)
    }

    /** The title of a page is known later than its address. */
    @Synchronized
    fun name(visit: Visit, title: String) {
        val now = visits[visit.time] ?: return
        if (now.title != title) put(now.copy(title = title))
    }

    /** Every word must be somewhere in the title or the address. The same address comes once. */
    @Synchronized
    fun find(words: String = "", limit: Int = 200): List<Visit> {
        val asked = fold(words).split(' ', '\t', '\n').filter { it.isNotEmpty() }
        return visits.values.reversed().asSequence()
            .filter { v -> fold("${v.title} ${v.url}").let { text -> asked.all { it in text } } }
            .distinctBy { it.url }.take(limit).toList()
    }

    /** Whether links to these addresses were followed before. */
    @Synchronized
    fun knows(urls: List<String>): List<Boolean> { val known = visits.values.mapTo(HashSet()) { it.url }; return urls.map { it in known } }

    /** Takes out all visits to an address, or everything since a time. */
    @Synchronized
    fun forget(url: String) { if (visits.values.removeAll { it.url == url }) save() }
    @Synchronized
    fun forgetSince(time: Long) { if (visits.keys.removeAll { it >= time }) save() }

    private fun put(visit: Visit) { visits[visit.time] = visit; log.add(line(visit)) }
    private fun save() = log.rewrite(visits.values.map(::line))
    private fun line(visit: Visit) = json.encodeToString(Visit.serializer(), visit.copy(title = visit.title.take(300).whole(), url = visit.url.take(8_192))).toByteArray()
    private companion object { const val HALF_HOUR = 30 * 60_000L }
}

/** Letters as the search of the core sees them. */
fun fold(text: String) = text.lowercase().replace('ё', 'е')
