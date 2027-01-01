package browser.fnq.logic

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

// What fnq-core keeps, as far as the phone shows it. What it does not know is left out when it is read, and is never written back.

@Serializable
data class Folder(
    val id: String, val name: String, val color: String = "grey", val order: Long = 0, val items: List<Item> = emptyList(),
    val look: Look = Look(), val parent: String? = null,
)

@Serializable
data class Look(val avatar: Avatar? = null, val cover: Cover = Cover())

@Serializable
data class Avatar(val kind: String, val text: String? = null, val name: String? = null, val file: String? = null)

@Serializable
data class Cover(val kind: String = "plain", val file: String? = null)

@Serializable
data class Site(val title: String, val url: String)

@Serializable
data class Item(val id: String, val title: String, val target: Target)

@Serializable
data class Target(val kind: String, val url: String? = null, val query: String? = null, val tabs: List<Site>? = null) {
    /** Apps, files, books and films lie on the computer. */
    val onlyComputer get() = kind !in setOf("site", "search", "window")
}

@Serializable
data class Board(val id: String, val name: String, val color: String = "grey", val order: Long = 0, val folder: String? = null)

@Serializable
data class Source(val url: String, val title: String, val quote: String)

@Serializable
data class Card(
    val id: String, val rev: Long, val folder: String? = null, val parent: String? = null, val title: String = "", val body: String = "",
    val source: Source? = null, val x: Double = 0.0, val y: Double = 0.0, val w: Double? = null, val h: Double? = null, val color: String? = null,
    val art: JsonObject? = null, val created: Long = 0, val updated: Long = 0, val trashed: Boolean = false,
)

@Serializable
data class Entry(
    val type: String, val id: String, val folder: String, val name: String? = null, val title: String? = null, val order: Long = 0, val what: What? = null,
)

@Serializable
data class What(val kind: String, val url: String? = null, val group: String? = null)

@Serializable
data class Hit(val id: String, val folder: String? = null, val title: String = "", val snippet: String = "", val source: String? = null)

/** Boards with the number of cards on each. The shared board has the empty id. */
data class Boards(val boards: List<Board>, val counts: Map<String, Int>)
