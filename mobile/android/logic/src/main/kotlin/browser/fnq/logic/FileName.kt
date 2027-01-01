package browser.fnq.logic

import java.io.ByteArrayOutputStream

/** A name for a file from a site. The site says what it likes, so nothing of it may lead out of the folder or look like something else. */
object FileName {
    private val STAR = Regex("""filename\*\s*=\s*(?:utf-8|iso-8859-1)'[^']*'([^;\s]+)""", RegexOption.IGNORE_CASE)
    private val QUOTED = Regex("""filename\s*=\s*"((?:[^"\\]|\\.)*)"""", RegexOption.IGNORE_CASE)
    private val PLAIN = Regex("""filename\s*=\s*([^;"\s]+)""", RegexOption.IGNORE_CASE)
    private const val MAX = 120

    /** `ending` is what the phone calls files of this kind, without a dot. */
    fun of(disposition: String?, url: String, ending: String?): String {
        val said = disposition.orEmpty()
        val name = STAR.find(said)?.let { decoded(it.groupValues[1]) }
            ?: QUOTED.find(said)?.let { it.groupValues[1].replace(Regex("""\\(.)"""), "$1") }
            ?: PLAIN.find(said)?.groupValues?.get(1)
            ?: if (Address.isWeb(url)) decoded(url.substringAfter("://").substringBefore('#').substringBefore('?').substringAfter('/', "").substringAfterLast('/')) else ""
        val good = safe(name).ifEmpty { "download" }
        return if ('.' in good || ending.isNullOrEmpty()) good else "$good.$ending"
    }

    fun safe(name: String): String {
        val clean = name.substringAfterLast('/').substringAfterLast('\\').filter { it >= ' ' && it !in "\u007f:*?\"<>|" && Character.getType(it) != Character.FORMAT.toInt() }
            .trim().trimStart('.').trimEnd('.', ' ').whole()
        if (clean.length <= MAX) return clean
        val end = clean.substringAfterLast('.', "").takeIf { it.length in 1..10 }?.let { ".$it" }.orEmpty()
        return clean.take(MAX - end.length).whole() + end
    }

    private fun decoded(text: String): String {
        val out = ByteArrayOutputStream()
        var i = 0
        while (i < text.length) {
            val code = if (text[i] == '%' && i + 3 <= text.length) text.substring(i + 1, i + 3).toIntOrNull(16) else null
            if (code != null) { out.write(code); i += 3 } else { out.write(text[i].toString().toByteArray()); i++ }
        }
        return out.toString(Charsets.UTF_8.name())
    }
}
