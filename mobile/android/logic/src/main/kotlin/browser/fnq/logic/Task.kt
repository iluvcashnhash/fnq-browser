package browser.fnq.logic

/** A line of a checklist in Markdown. A task for a certain day ends with `📅 2026-12-27`. The same rules as in `extension/lib/tasks.js`. */
data class Task(val at: Int, val line: String, val text: String, val done: Boolean, val day: String?) {
    fun ticked(on: Boolean): String = TASK.replace(line) { m -> m.groupValues[1] + (if (on) "x" else " ") + m.groupValues[3] + m.groupValues[4] }

    companion object {
        private val TASK = Regex("""^(\s*[-*] \[)([ xXхХ])(] )(.*)$""")
        private val DAY = Regex("""(?:^|\s+)📅\s*(\d{4}-\d\d-\d\d)\s*$""")

        fun of(body: String): List<Task> = body.split("\n").mapIndexedNotNull { at, line ->
            val m = TASK.find(line) ?: return@mapIndexedNotNull null
            val words = m.groupValues[4]
            val day = DAY.find(words)?.takeIf { real(it.groupValues[1]) }
            Task(at, line, if (day == null) words else words.substring(0, day.range.first), m.groupValues[2] != " ", day?.groupValues?.get(1))
        }

        /** What is to be done on this day, with what was left from earlier ones. */
        fun now(body: String, today: String) = of(body).filter { !it.done && (it.day == null || it.day <= today) }

        private fun real(day: String) = try { java.time.LocalDate.parse(day); true } catch (_: java.time.DateTimeException) { false }
    }
}
