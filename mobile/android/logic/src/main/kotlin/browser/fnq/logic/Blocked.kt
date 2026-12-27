package browser.fnq.logic

/**
 * How many requests of a page were blocked: those that uBlock Origin tells in its badge, and those that the engine stopped after it.
 * uBlock Origin sees a request first, so nothing is counted twice. Cookies that were kept back are not requests and do not count.
 */
data class Blocked(val byBlocker: Int = 0, val byEngine: Set<String> = emptySet()) {
    val count get() = byBlocker + byEngine.size
    fun engine(url: String) = copy(byEngine = byEngine + url)
    fun badge(text: String?) = copy(byBlocker = numberOf(text))

    companion object {
        /** uBlock Origin writes 1234 as `1.2K`. Something else, such as `!`, is no number. */
        fun numberOf(badge: String?): Int {
            val m = Regex("""^(\d+)(?:[.,](\d))?\s*([kKmM])?$""").find(badge?.trim().orEmpty()) ?: return 0
            val unit = when (m.groupValues[3].lowercase()) { "k" -> 1_000; "m" -> 1_000_000; else -> 1 }
            return (m.groupValues[1].toLongOrNull()?.times(unit)?.plus((m.groupValues[2].toIntOrNull() ?: 0) * unit / 10) ?: 0).coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
        }
    }
}
