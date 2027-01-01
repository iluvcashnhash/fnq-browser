package browser.fnq.logic

import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json

/** Where tabs lie: in a folder, beside all folders, or in private. */
@Serializable
data class Space(val folder: String? = null, val private: Boolean = false) {
    init { require(folder == null || !private) { "private tabs belong to no folder" } }
    /** Sites in one folder cannot see that the person is signed in in another one. */
    val context get() = folder?.let { "fnq-$it" }
    companion object { val PRIVATE = Space(private = true) }
}

@Serializable
data class Tab(
    val id: String, val space: Space, val url: String = "", val title: String = "",
    /** What the engine needs to show it again as it was, with its way back. */
    val state: String? = null,
    /** When it was last looked at. */
    val seen: Long = 0,
)

/** All open tabs. Every change gives a new list, so a screen never sees half of one. */
data class Tabs(val all: List<Tab> = emptyList(), val space: Space = Space(), private val closed: List<Pair<Int, Tab>> = emptyList()) {
    /** The tab that was looked at last in the space that is open. */
    val current: Tab? get() = lastIn(space)
    val canUndo get() = closed.isNotEmpty()

    operator fun get(id: String) = all.find { it.id == id }
    fun inSpace(space: Space) = all.filter { it.space == space }
    fun lastIn(space: Space) = inSpace(space).maxByOrNull { it.seen }
    fun go(space: Space) = copy(space = space)

    /** A tab from a link comes next to the page that the link was on. */
    fun open(tab: Tab, beside: String? = null): Tabs {
        val at = all.indexOfFirst { it.id == beside }.let { if (it < 0) all.size else it + 1 }
        return copy(all = all.toMutableList().apply { add(at, tab) })
    }
    fun select(id: String, now: Long): Tabs {
        val tab = this[id] ?: return this
        return change(id) { it.copy(seen = maxOf(now, all.maxOf(Tab::seen) + 1)) }.go(tab.space)
    }
    fun change(id: String, how: (Tab) -> Tab) = copy(all = all.map { if (it.id == id) how(it) else it })

    /** A private tab is gone for good. */
    fun close(id: String): Tabs {
        val at = all.indexOfFirst { it.id == id }
        if (at < 0) return this
        val kept = if (all[at].space.private) closed else (closed + (at to all[at])).takeLast(MAX_CLOSED)
        return copy(all = all - all[at], closed = kept)
    }
    fun undo(): Tabs {
        val (at, tab) = closed.lastOrNull() ?: return this
        return copy(all = all.toMutableList().apply { add(at.coerceAtMost(size), tab) }, closed = closed.dropLast(1))
    }

    /** Tabs of a folder that is no longer there stay, beside the others. */
    fun keepIn(folders: Set<String>): Tabs {
        fun known(space: Space) = if (space.folder == null || space.folder in folders) space else Space()
        return copy(all = all.map { it.copy(space = known(it.space)) }, space = known(space), closed = closed.map { (at, tab) -> at to tab.copy(space = known(tab.space)) })
    }

    /** What is written down for the next start: never anything private, also not that it was open. */
    fun keep(): String = json.encodeToString(Kept.serializer(), Kept(all.filter { !it.space.private }, if (space.private) Space() else space))

    @Serializable
    private data class Kept(val tabs: List<Tab>, val space: Space)

    companion object {
        private const val MAX_CLOSED = 20
        private val json = Json { ignoreUnknownKeys = true }

        /** What cannot be read is no reason not to start. */
        fun from(kept: String?): Tabs = try {
            if (kept == null) Tabs() else json.decodeFromString(Kept.serializer(), kept).let { Tabs(it.tabs.filter { tab -> !tab.space.private }, it.space) }
        } catch (_: SerializationException) { Tabs() } catch (_: IllegalArgumentException) { Tabs() }

        /** The neighbour in the row of spaces. The row has ends, as the desktops of a Mac do. */
        fun beside(row: List<Space>, now: Space, by: Int): Space = row.getOrNull((row.indexOf(now).takeIf { it >= 0 } ?: 0) + by) ?: now
    }
}
