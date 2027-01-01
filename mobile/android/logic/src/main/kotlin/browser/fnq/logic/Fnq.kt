package browser.fnq.logic

import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

private const val MAX_TITLE = 200

/** The questions that the screens ask, with answers that they can show. */
class Fnq(private val core: Core) {
    private fun <T> read(kind: DeserializationStrategy<T>, value: JsonElement): T = json.decodeFromJsonElement(kind, value)

    /** Lists come in pieces. */
    private fun <T> all(op: String, name: String, kind: DeserializationStrategy<T>, vararg fields: Pair<String, JsonElement?>): List<T> {
        val out = mutableListOf<T>()
        var offset = 0
        while (true) {
            val page = core.call(op, *fields, "offset" to JsonPrimitive(offset)).jsonObject
            page.getValue(name).jsonArray.mapTo(out) { read(kind, it) }
            val next = page["next"]
            if (next == null || next is JsonNull) return out
            check(next.jsonPrimitive.int > offset) { "the core sends the same piece again" }
            offset = next.jsonPrimitive.int
        }
    }

    // Folders

    fun folders(): List<Folder> = all("folder_list", "folders", Folder.serializer()).sortedBy { it.order }
    fun addFolder(name: String, parent: String? = null): Folder = read(Folder.serializer(), core.call("folder_create", "name" to text(name), "parent" to text(parent)))
    fun changeFolder(id: String, name: String, color: String): Folder = read(Folder.serializer(), core.call("folder_update", "id" to text(id), "name" to text(name), "color" to text(color)))
    fun removeFolder(id: String) { core.call("folder_delete", "id" to text(id)) }
    fun addSite(folder: String, site: Site): Folder = read(Folder.serializer(), core.call("item_add_site", "folder" to text(folder), "title" to text(site.title), "url" to text(site.url)))
    fun addWindow(folder: String, title: String, tabs: List<Site>): Folder =
        read(Folder.serializer(), core.call("item_add_window", "folder" to text(folder), "title" to text(title), "tabs" to JsonArray(tabs.map(::site))))
    fun removeItem(folder: String, item: String) { core.call("item_remove", "folder" to text(folder), "item" to text(item)) }
    fun restoreItem(folder: String, item: String) { core.call("items_restore", "folder" to text(folder), "items" to texts(listOf(item))) }

    // Bookmarks

    fun shelf(folder: String?): List<Entry> = all("shelf_list", "entries", Entry.serializer(), "folder" to text(folder))
    /** False if the folder has it already. */
    fun addMark(folder: String, site: Site): Boolean {
        val link = JsonObject(mapOf("title" to text(site.title), "url" to text(site.url), "kind" to JsonPrimitive("auto")))
        val answer = core.call("shelf_add", "folder" to text(folder), "group" to null, "links" to JsonArray(listOf(link))).jsonObject
        if (answer["refused"]?.jsonPrimitive?.int != 0) throw CoreError("invalid", "not a web address")
        return answer.getValue("ids").jsonArray.isNotEmpty()
    }
    fun removeMark(id: String) { core.call("shelf_remove", "ids" to texts(listOf(id))) }
    fun restoreMark(id: String) { core.call("shelf_restore", "ids" to texts(listOf(id))) }

    // Boards

    fun boards(): Boards {
        val answer = core.call("board_list").jsonObject
        return Boards(
            answer.getValue("boards").jsonArray.map { read(Board.serializer(), it) }.sortedBy { it.order },
            answer.getValue("counts").jsonObject.mapValues { it.value.jsonPrimitive.int },
        )
    }
    fun addBoard(name: String, folder: String?): Board = read(Board.serializer(), core.call("board_create", "name" to text(name), "folder" to text(folder)))
    fun cards(board: String?): List<Card> = all("card_list", "cards", Card.serializer(), "folder" to text(board), "trashed" to JsonPrimitive(false))

    /** Puts a new card below the others, where the canvas has room for it. */
    fun addCard(board: String?, title: String, body: String, source: Source? = null): Card {
        val (x, y) = placeFor(cards(board))
        val from = source?.let { JsonObject(mapOf("url" to text(it.url), "title" to text(it.title), "quote" to text(it.quote))) }
        return read(Card.serializer(), core.call(
            "card_create", "folder" to text(board), "parent" to null, "title" to text(title), "body" to text(body), "source" to from,
            "x" to JsonPrimitive(x), "y" to JsonPrimitive(y), "color" to null, "w" to null, "h" to null, "art" to null,
        ))
    }
    fun saveCard(card: Card, title: String, body: String): Card =
        read(Card.serializer(), core.call("card_save", "id" to text(card.id), "rev" to JsonPrimitive(card.rev), "title" to text(title), "body" to text(body)))
    fun trashCard(id: String) { core.call("card_trash", "id" to text(id)) }
    fun restoreCard(id: String) { core.call("card_restore", "id" to text(id)) }
    fun search(query: String): List<Hit> = core.call("search", "query" to text(query)).jsonArray.map { read(Hit.serializer(), it) }

    // The home page

    /** The card with the tasks. `board` and `tasks` are used only when they are made. */
    fun home(board: String, tasks: String): Card = read(Card.serializer(), core.call("home", "board" to text(board), "tasks" to text(tasks)))

    /** Ticks a task off, or on again. If the card was changed meanwhile, the task is looked for once more. */
    fun tick(board: String, tasks: String, task: Task, done: Boolean) {
        for (left in 4 downTo 0) {
            val card = home(board, tasks)
            val lines = card.body.split("\n").toMutableList()
            val at = if (lines.getOrNull(task.at) == task.line) task.at else lines.indexOf(task.line)
            if (at < 0) throw CoreError("conflict", "the task has changed")
            lines[at] = task.ticked(done)
            try {
                saveCard(card, card.title, lines.joinToString("\n"))
                return
            } catch (e: CoreError) {
                if (e.code != "conflict" || left == 0) throw e
            }
        }
    }
}

/** Below the lowest card, at its left edge. The canvas makes cards 230 wide, and one without a height is counted as 180. */
internal fun placeFor(cards: List<Card>): Pair<Double, Double> {
    val lowest = cards.maxByOrNull { it.y + (it.h ?: 180.0) } ?: return 0.0 to 0.0
    return cards.minOf { it.x } to lowest.y + (lowest.h ?: 180.0) + 30.0
}

/** The first line is the title. A long first line would be cut as a title, so then the whole text goes into the body. */
fun noteOf(text: String): Pair<String, String> {
    val lines = text.trim().split("\n", limit = 2)
    return if (lines[0].length <= MAX_TITLE) lines[0].trim() to lines.getOrElse(1) { "" }.trim() else "" to text.trim()
}
