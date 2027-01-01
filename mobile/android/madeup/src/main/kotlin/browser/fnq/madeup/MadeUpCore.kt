package browser.fnq.madeup

import browser.fnq.logic.Address
import browser.fnq.logic.Computer
import browser.fnq.logic.CoreError
import browser.fnq.logic.Exchanged
import browser.fnq.logic.WholeCore
import java.util.UUID
import java.util.concurrent.Semaphore
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long

private typealias Fields = Map<String, JsonElement>
private class Refused(val code: String, message: String) : Exception(message)

/**
 * Answers a part of `fnq_core::api` as the real core does, and refuses what it refuses: unknown fields, an old `rev`, addresses
 * that are not of the web. `kept` is what an earlier one has saved, and `save` gets everything after each change.
 */
class MadeUpCore(kept: String? = null, private val now: () -> Long = System::currentTimeMillis, private val save: (String) -> Unit = {}) : WholeCore {
    private val folders = LinkedHashMap<String, JsonObject>()
    private val boards = LinkedHashMap<String, JsonObject>()
    private val cards = LinkedHashMap<String, JsonObject>()
    private val entries = LinkedHashMap<String, JsonObject>()
    private val removed = mutableListOf<Triple<String, Int, JsonObject>>()
    private val unshelved = LinkedHashMap<String, JsonObject>()
    /** How often it was asked, for tests. */
    @Volatile var asked = 0
        private set

    init {
        kept?.let { Json.parseToJsonElement(it).jsonObject }?.let { all ->
            for ((name, map) in tables()) all.getValue(name).jsonArray.forEach { map[it.jsonObject.id] = it.jsonObject }
        }
    }
    private fun tables() = mapOf("folders" to folders, "boards" to boards, "cards" to cards, "entries" to entries)

    @Synchronized
    override fun ask(request: String): String {
        asked++
        return try {
            val fields = try { Json.parseToJsonElement(request).jsonObject } catch (_: IllegalArgumentException) { throw Refused("storage", "not a request") }
            val op = fields["op"]?.jsonPrimitive?.contentOrNull ?: throw Refused("storage", "no op")
            val answer = answer(op, fields - "op")
            if (op !in READS) save(JsonObject(tables().mapValues { JsonArray(it.value.values.toList()) }).toString())
            JsonObject(mapOf("ok" to answer)).toString()
        } catch (e: Refused) {
            JsonObject(mapOf("error" to obj("code" to s(e.code), "message" to s(e.message)))).toString()
        }
    }

    private fun answer(op: String, f: Fields): JsonElement = when (op) {
        "ping" -> { f.only(); obj("version" to s("made up")) }
        "folder_list" -> { f.only("offset"); page("folders", folders.values.sortedBy { it.long("order") }, f) }
        "folder_create" -> {
            f.only("name", "parent")
            f.maybe("parent")?.let(::folder)
            put(folders, obj("id" to id(), "name" to s(short(f.text("name"))), "color" to s(COLORS[folders.size % COLORS.size]), "order" to n((folders.values.maxOfOrNull { it.long("order") } ?: -1) + 1),
                "items" to JsonArray(emptyList()), "look" to obj("avatar" to JsonNull, "cover" to obj("kind" to s("plain"))), "parent" to (f["parent"] ?: JsonNull)))
        }
        "folder_update" -> { f.only("id", "name", "color"); if (f.text("color") !in COLORS) throw Refused("storage", "not a color"); put(folders, folder(f.text("id")) + obj("name" to s(short(f.text("name"))), "color" to f.getValue("color"))) }
        "folder_look" -> { f.only("id", "look"); put(folders, folder(f.text("id")) + obj("look" to f.getValue("look"))) }
        "folder_delete" -> {
            f.only("id")
            val id = folder(f.text("id")).id
            cards.replaceAll { _, c -> if (c.maybe("folder") == id) c + obj("folder" to JsonNull) else c }
            boards.replaceAll { _, b -> if (b.maybe("folder") == id) b + obj("folder" to JsonNull) else b }
            entries.values.removeAll { it.text("folder") == id }
            folders.remove(id); JsonNull
        }
        "item_add_site" -> { f.only("folder", "title", "url"); addItem(f.text("folder"), titled(f.text("title"), f.text("url")), obj("kind" to s("site"), "url" to s(web(f.text("url"))))) }
        "item_add_window" -> {
            f.only("folder", "title", "tabs")
            val tabs = f.getValue("tabs").jsonArray.map { it.jsonObject }.filter { Address.fromOutside(it.text("url")) != null }.map { obj("title" to s(titled(it.text("title"), it.text("url"))), "url" to it.getValue("url")) }
            if (tabs.isEmpty()) throw Refused("invalid", "no tab can be saved")
            addItem(f.text("folder"), f.text("title").ifBlank { tabs[0].text("title") }, obj("kind" to s("window"), "tabs" to JsonArray(tabs)))
        }
        "item_remove" -> {
            f.only("folder", "item")
            val at = folder(f.text("folder"))
            val items = at.getValue("items").jsonArray.map { it.jsonObject }
            val gone = items.indexOfFirst { it.id == f.text("item") }
            if (gone >= 0) removed += Triple(at.id, gone, items[gone])
            put(folders, at + obj("items" to JsonArray(items.filterIndexed { i, _ -> i != gone })))
        }
        "items_restore" -> {
            f.only("folder", "items")
            val at = folder(f.text("folder"))
            val asked = f.getValue("items").jsonArray.map { it.jsonPrimitive.content }
            val items = at.getValue("items").jsonArray.toMutableList()
            for (r in removed.filter { it.first == at.id && it.third.id in asked }.reversed()) items.add(r.second.coerceAtMost(items.size), r.third)
            removed.removeAll { it.first == at.id && it.third.id in asked }
            put(folders, at + obj("items" to JsonArray(items)))
        }
        "board_list" -> {
            f.only()
            obj("boards" to JsonArray(boards.values.sortedBy { it.long("order") }), "counts" to JsonObject(cards.values.filter { !it.yes("trashed") }.groupingBy { it.maybe("folder").orEmpty() }.eachCount().mapValues { n(it.value) }))
        }
        "board_create" -> {
            f.only("name", "folder")
            f.maybe("folder")?.let(::folder)
            put(boards, obj("id" to id(), "name" to s(short(f.text("name"))), "color" to s(COLORS[boards.size % COLORS.size]), "order" to n((boards.values.maxOfOrNull { it.long("order") } ?: -1) + 1), "folder" to (f["folder"] ?: JsonNull)))
        }
        "card_list" -> {
            f.only("folder", "trashed", "offset")
            val trashed = f.getValue("trashed").jsonPrimitive.boolean
            page("cards", cards.values.filter { it.yes("trashed") == trashed && (trashed || it.maybe("folder") == f.maybe("folder")) }, f)
        }
        "card_create" -> {
            f.only("folder", "parent", "title", "body", "source", "x", "y", "color", "w", "h", "label", "layer", "art")
            f.maybe("folder")?.let { if (it !in folders && it !in boards) throw Refused("not_found", "not found") }
            (f["source"] as? JsonObject)?.let { web(it.text("url")); it.text("title"); it.text("quote") }
            put(cards, obj("id" to id(), "rev" to n(1), "folder" to (f["folder"] ?: JsonNull), "parent" to (f["parent"] ?: JsonNull), "title" to s(f.text("title").trim().take(200)), "body" to s(f.text("body")),
                "source" to (f["source"] ?: JsonNull), "x" to f.getValue("x"), "y" to f.getValue("y"), "w" to (f["w"] ?: JsonNull), "h" to (f["h"] ?: JsonNull), "layer" to (f["layer"] ?: n(0)), "color" to (f["color"] ?: JsonNull),
                "art" to (f["art"] ?: JsonNull), "created" to n(now()), "updated" to n(now()), "trashed" to JsonPrimitive(false)))
        }
        "card_save" -> {
            f.only("id", "rev", "title", "body")
            val card = card(f.text("id"))
            if (card.long("rev") != f.getValue("rev").jsonPrimitive.long) throw Refused("conflict", "this card was changed elsewhere")
            put(cards, card + obj("rev" to n(card.long("rev") + 1), "title" to s(f.text("title").trim().take(200)), "body" to s(f.text("body")), "updated" to n(now())))
        }
        "card_trash" -> { f.only("id"); put(cards, card(f.text("id")) + obj("trashed" to JsonPrimitive(true))) }
        "card_restore" -> { f.only("id"); put(cards, card(f.text("id")) + obj("trashed" to JsonPrimitive(false))) }
        "home" -> {
            f.only("board", "tasks")
            if (HOME !in boards) put(boards, obj("id" to s(HOME), "name" to s(short(f.text("board"))), "color" to s("yellow"), "order" to n((boards.values.maxOfOrNull { it.long("order") } ?: -1) + 1), "folder" to JsonNull))
            val tasks = cards[TASKS] ?: obj("id" to s(TASKS), "rev" to n(1), "title" to s(short(f.text("tasks"))), "body" to s(""), "source" to JsonNull, "x" to n(0), "y" to n(0), "created" to n(now()), "updated" to n(now()))
            put(cards, tasks + obj("folder" to s(HOME), "parent" to JsonNull, "trashed" to JsonPrimitive(false)))
        }
        "search" -> {
            f.only("query")
            val words = f.text("query").lowercase().split(' ').filter { it.isNotEmpty() }
            JsonArray(if (words.isEmpty()) emptyList() else cards.values.filter { c ->
                val text = (c.text("title") + " " + c.text("body") + " " + c["source"].toString()).lowercase()
                !c.yes("trashed") && words.all { it in text }
            }.map { c -> obj("id" to s(c.id), "folder" to (c["folder"] ?: JsonNull), "title" to s(c.text("title")), "snippet" to s(c.text("body").take(160)), "source" to ((c["source"] as? JsonObject)?.get("title") ?: JsonNull)) })
        }
        "shelf_list" -> { f.only("folder", "offset"); page("entries", entries.values.filter { f.maybe("folder") == null || it.text("folder") == f.maybe("folder") }.sortedBy { it.long("order") }, f) }
        "shelf_add" -> {
            f.only("folder", "group", "links")
            val at = folder(f.text("folder")).id
            val (good, bad) = f.getValue("links").jsonArray.map { it.jsonObject }.partition { Address.fromOutside(it.text("url")) != null }
            val (known, new) = good.partition { link -> entries.values.any { it.text("folder") == at && it["what"]?.jsonObject?.maybe("url") == link.text("url") } }
            val added = new.map { put(entries, obj("type" to s("thing"), "id" to id(), "folder" to s(at), "title" to s(titled(it.text("title"), it.text("url"))), "order" to n(entries.size), "created" to n(now()), "what" to obj("kind" to s("bookmark"), "url" to it.getValue("url"), "group" to (f["group"] ?: JsonNull)))) }
            obj("ids" to JsonArray(added.map { it.jsonObject.getValue("id") }), "added" to JsonArray(added), "known" to JsonArray(known), "refused" to n(bad.size))
        }
        "shelf_remove" -> { f.only("ids"); f.getValue("ids").jsonArray.forEach { id -> entries.remove(id.jsonPrimitive.content)?.let { unshelved[it.id] = it } }; JsonNull }
        "shelf_restore" -> { f.only("ids"); f.getValue("ids").jsonArray.forEach { id -> unshelved.remove(id.jsonPrimitive.content)?.let { entries[it.id] = it } }; JsonNull }
        "item_pick_app", "item_pick_file", "item_open", "export" -> throw Refused("only_computer", "only on a computer")
        else -> throw Refused("storage", "unknown variant `$op`")
    }

    // The computer

    /** What the made-up computer does when it is called: it changes this data with [ask], waits, or throws a [CoreError]. */
    @Volatile var computer: (MadeUpCore) -> Exchanged = { Exchanged("desk", "Стол") }
    private val paired = LinkedHashMap<String, Computer>()
    private val turn = Semaphore(1)
    @Volatile private var stopped = false
    private var before: Map<String, Map<String, JsonObject>>? = null

    override fun pair(code: String, name: String): Exchanged { if (!code.startsWith("FNQ1.")) throw CoreError("meet_bad_code", "no code"); return talk() }
    override fun exchange(computer: String): Exchanged { synchronized(this) { if (computer !in paired) throw CoreError("not_found", "not paired") }; return talk() }
    private fun talk(): Exchanged {
        if (!turn.tryAcquire()) throw CoreError("meet_busy", "one runs already")
        try {
            stopped = false
            val old = synchronized(this) { tables().mapValues { it.value.toMap() } }
            val done = computer(this)
            synchronized(this) { before = old; paired[done.computer] = Computer(done.computer, done.name, now()) }
            return done
        } finally { turn.release() }
    }
    /** For [computer]: a person there who thinks until this side has had enough. */
    fun waitForStop(): Nothing { while (!stopped) Thread.sleep(5); throw CoreError("meet_broken_off", "broken off") }
    override fun stopExchange() { stopped = true }
    @Synchronized override fun computers() = paired.values.toList()
    @Synchronized override fun forgetComputer(computer: String) { paired.remove(computer) }
    /** The real core leaves alone what was changed since. This one takes back everything. */
    @Synchronized override fun undoExchange(): Exchanged {
        val old = before ?: throw CoreError("not_found", "nothing to undo")
        val gone = tables().entries.sumOf { (name, map) -> map.keys.count { it !in old.getValue(name) } }
        for ((name, map) in tables()) { map.clear(); map.putAll(old.getValue(name)) }
        before = null
        return Exchanged("desk", "Стол", removed = gone.toLong())
    }

    private fun addItem(folder: String, title: String, target: JsonObject): JsonElement {
        val at = folder(folder)
        val items = at.getValue("items").jsonArray
        if (items.any { it.jsonObject["target"] == target }) return at
        return put(folders, at + obj("items" to JsonArray(items + obj("id" to id(), "title" to s(title.take(200)), "target" to target))))
    }
    private fun folder(id: String) = folders[id] ?: throw Refused("not_found", "not found")
    private fun card(id: String) = cards[id] ?: throw Refused("not_found", "not found")
    private fun put(table: MutableMap<String, JsonObject>, row: JsonObject): JsonElement { table[row.id] = row; return row }
    private fun web(url: String) = Address.fromOutside(url) ?: throw Refused("invalid", "only http and https addresses can be saved")
    private fun titled(title: String, url: String) = title.trim().ifEmpty { Address.host(url).orEmpty() }
    private fun short(text: String) = text.trim().take(200).ifEmpty { throw Refused("invalid", "the text is empty") }

    /** Two at a time, so that whoever asks has to ask on. */
    private fun page(name: String, all: List<JsonObject>, f: Fields): JsonElement {
        val offset = f["offset"]?.jsonPrimitive?.int ?: 0
        val end = minOf(offset + 2, all.size)
        return obj(name to JsonArray(all.subList(minOf(offset, end), end)), "next" to if (end < all.size) n(end) else JsonNull)
    }

    private companion object {
        const val HOME = "home"
        const val TASKS = "home-tasks"
        val READS = setOf("ping", "folder_list", "board_list", "card_list", "shelf_list", "search")
        val COLORS = listOf("pink", "purple", "blue", "cyan", "green", "yellow", "orange", "red", "grey")
        fun s(value: String?): JsonElement = JsonPrimitive(value)
        fun n(value: Number): JsonElement = JsonPrimitive(value)
        fun id(): JsonElement = JsonPrimitive(UUID.randomUUID().toString().replace("-", ""))
        fun obj(vararg fields: Pair<String, JsonElement>) = JsonObject(mapOf(*fields))
        operator fun JsonObject.plus(other: JsonObject) = JsonObject((this as Map<String, JsonElement>) + (other as Map<String, JsonElement>))
        val JsonObject.id get() = text("id")
        fun Fields.maybe(name: String) = (this[name] as? JsonPrimitive)?.contentOrNull
        fun Fields.text(name: String) = maybe(name) ?: throw Refused("storage", "missing field `$name`")
        fun JsonObject.long(name: String) = getValue(name).jsonPrimitive.long
        fun JsonObject.yes(name: String) = this[name]?.jsonPrimitive?.boolean == true
        fun Fields.only(vararg names: String) { (keys - names.toSet()).firstOrNull()?.let { throw Refused("storage", "unknown field `$it`") } }
    }
}
