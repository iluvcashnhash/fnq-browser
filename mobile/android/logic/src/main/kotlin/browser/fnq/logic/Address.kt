package browser.fnq.logic

import java.net.IDN
import java.net.URLEncoder

/** What a typed text leads to. */
sealed interface Go {
    val url: String
    data class Open(override val url: String) : Go
    data class Search(val words: String) : Go {
        override val url = "https://www.google.com/search?q=" + URLEncoder.encode(words, "UTF-8")
    }
}

/** The same rules as `addressOf` in `extension/lib/web.js`. */
object Address {
    private val WHOLE = Regex("""^https?://\S+$""", RegexOption.IGNORE_CASE)
    private val NUMBERS = Regex("""^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(/\S*)?$""", RegexOption.IGNORE_CASE)
    private val NAME = Regex("""^([\p{L}\d-]+\.)+\p{L}{2,}(:\d+)?([/?#]\S*)?$""", RegexOption.IGNORE_CASE)
    private const val MAX = 8_192

    fun of(typed: String): Go {
        val text = typed.trim()
        return when {
            WHOLE.matches(text) -> Go.Open(text)
            NUMBERS.matches(text) -> Go.Open("http://$text")
            NAME.matches(text) -> Go.Open("https://$text")
            else -> Go.Search(text)
        }
    }

    /** An address that another app or a site hands over. Only the web opens: no files, scripts or pages of the browser itself. */
    fun fromOutside(uri: String?): String? = uri?.trim()?.takeIf { it.length <= MAX && isWeb(it) && host(it) != null }

    fun isWeb(url: String?) = url != null && WHOLE.matches(url)

    fun host(url: String): String? {
        // Not java.net.URI for all of it: it refuses addresses that every browser opens.
        val rest = url.substringAfter("://", "").substringBefore('/').substringBefore('?').substringBefore('#').substringAfterLast('@')
        val host = if (rest.startsWith("[")) rest.substringBefore(']') + "]" else rest.substringBefore(':')
        return host.lowercase().ifEmpty { null }
    }

    /**
     * What stands in the address field: the site, and nothing that only looks like it. A name with letters of different scripts
     * stays in its coded form, so that `аpple.com` with a Cyrillic letter cannot pass for another site.
     */
    fun shown(url: String): String {
        val host = host(url)?.removePrefix("www.") ?: return url
        val plain = try { IDN.toUnicode(host) } catch (_: IllegalArgumentException) { host }
        return if (plain.split('.').all(::oneScript) && !looksLatin(plain)) plain else host
    }

    private fun scripts(label: String) = label.filter { it.isLetter() }.map { Character.UnicodeScript.of(it.code) }.toSet()
    private fun oneScript(label: String) = scripts(label).size <= 1

    /** Cyrillic words that consist only of letters which look like Latin ones, in front of an ending that is not Cyrillic. */
    private fun looksLatin(host: String): Boolean {
        val end = host.substringAfterLast('.')
        if (scripts(end) == setOf(Character.UnicodeScript.CYRILLIC)) return false
        return host.split('.').any { label -> scripts(label) == setOf(Character.UnicodeScript.CYRILLIC) && label.all { it in "асԁеһіјӏорԛѕԝхуъьҽпгѵѡ-0123456789" } }
    }
}

/** What another app hands over: a page, or a text with or without the page that it is from. */
sealed interface Shared {
    data class Page(val site: Site) : Shared
    data class Words(val text: String) : Shared

    companion object {
        private val LINK = Regex("""https?://\S+""", RegexOption.IGNORE_CASE)

        fun of(subject: String?, text: String?): Shared? {
            val words = text?.trim().orEmpty()
            val link = LINK.find(words)
            val url = Address.fromOutside(link?.value)
            if (link == null || url == null) return words.ifEmpty { subject?.trim().orEmpty() }.ifEmpty { null }?.let(::Words)
            val rest = words.removeRange(link.range).trim().trim('-', '–', '—', ':', '"', '«', '»').trim()
            // Browsers send a title and a link. A longer text is something that was written, and its link belongs to it.
            if (rest.length > 200 || rest.contains('\n')) return Words(words)
            return Page(Site(subject?.trim().orEmpty().ifEmpty { rest }.ifEmpty { Address.shown(url) }, url))
        }
    }
}
