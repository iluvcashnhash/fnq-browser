import Foundation

/// The core as the screens use it: requests with names, away from the main thread, one after another.
public final class Fnq: Sendable {
    public let core: Core
    private let queue = DispatchQueue(label: "browser.fnq.core", qos: .userInitiated)
    /// An exchange may take minutes, so it does not stand in the way of the requests.
    private let way = DispatchQueue(label: "browser.fnq.exchange", qos: .userInitiated)
    public init(_ core: Core) { self.core = core }

    /* ---------- asking ---------- */

    struct Answer<T: Decodable>: Decodable { let ok: T?; let error: Failure? }
    /// For requests whose answer nobody needs.
    struct Nothing: Decodable { init(from decoder: Decoder) throws {} }
    /// An element that this version cannot read is left out, and the others stay.
    struct Maybe<T: Decodable>: Decodable {
        let value: T?
        init(from decoder: Decoder) throws { value = try? T(from: decoder) }
    }
    /// `{"folders":[…],"next":null}` with any name for the list.
    struct Page<T: Decodable>: Decodable {
        let list: [T]
        let next: Int?
        struct Key: CodingKey { let stringValue: String; var intValue: Int? { nil }; init?(stringValue: String) { self.stringValue = stringValue }; init?(intValue: Int) { nil } }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Key.self)
            next = try c.decodeIfPresent(Int.self, forKey: Key(stringValue: "next")!)
            guard let name = c.allKeys.first(where: { $0.stringValue != "next" }) else { list = []; return }
            list = try c.decode([Maybe<T>].self, forKey: name).compactMap(\.value)
        }
    }

    /// Sends the text as it is. The board's page speaks to the core this way.
    public func raw(_ request: String) async -> String {
        await withCheckedContinuation { done in queue.async { [core] in done.resume(returning: core.ask(request)) } }
    }

    func ask<T: Decodable>(_ op: String, _ fields: [String: Any?] = [:], as type: T.Type = T.self) async throws -> T {
        var all = fields.mapValues { $0 ?? NSNull() }
        all["op"] = op
        let request = String(decoding: try JSONSerialization.data(withJSONObject: all), as: UTF8.self)
        let text = await raw(request)
        let answer: Answer<T>
        do { answer = try JSONDecoder().decode(Answer<T>.self, from: Data(text.utf8)) } catch { throw Failure("answer", "\(op): \(error)") }
        if let error = answer.error { throw error }
        if let ok = answer.ok { return ok }
        // An answer of `null` is right only where nobody waits for more.
        if let nothing = try? JSONDecoder().decode(T.self, from: Data("null".utf8)) { return nothing }
        throw Failure("answer", "\(op) has answered nothing")
    }
    private func tell(_ op: String, _ fields: [String: Any?]) async throws { let _: Nothing = try await ask(op, fields) }

    private func all<T: Decodable>(_ op: String, _ fields: [String: Any?] = [:]) async throws -> [T] {
        var (out, offset) = ([T](), Optional(0))
        while let at = offset {
            let page: Page<T> = try await ask(op, fields.merging(["offset": at]) { _, new in new })
            out += page.list
            guard page.next.map({ $0 > at }) ?? true else { throw Failure("answer", "\(op) goes round in circles") }
            offset = page.next
        }
        return out
    }

    /* ---------- folders ---------- */

    public func folders() async throws -> [Folder] { try await all("folder_list").sorted { ($0.order, $0.id) < ($1.order, $1.id) } }
    public func addFolder(_ name: String, in parent: String?) async throws -> Folder { try await ask("folder_create", ["name": name, "parent": parent]) }
    public func change(folder: String, name: String, color: Tint) async throws { try await tell("folder_update", ["id": folder, "name": name, "color": color.rawValue]) }
    /// The cover goes back as it came, because the core takes both together.
    public func setSign(_ emoji: String?, of folder: Folder) async throws {
        let avatar: Any? = emoji.map { ["kind": "emoji", "text": $0] }
        let cover: [String: Any] = switch folder.look?.cover {
        case .tint: ["kind": "tint"]
        case .solid: ["kind": "solid"]
        case .picture(let file, let mime, let bytes): ["kind": "picture", "file": file, "mime": mime, "bytes": bytes]
        case .plain, nil: ["kind": "plain"]
        }
        try await tell("folder_look", ["id": folder.id, "look": ["avatar": avatar ?? NSNull(), "cover": cover] as [String: Any]])
    }
    public func remove(folder: String) async throws { try await tell("folder_delete", ["id": folder]) }

    public func addSite(_ site: Site, to folder: String) async throws { try await tell("item_add_site", ["folder": folder, "title": site.title, "url": site.url]) }
    public func addWindow(_ title: String, _ tabs: [Site], to folder: String) async throws {
        try await tell("item_add_window", ["folder": folder, "title": title, "tabs": tabs.map { ["title": $0.title, "url": $0.url] }])
    }
    public func remove(item: String, from folder: String) async throws { try await tell("item_remove", ["folder": folder, "item": item]) }
    public func restore(item: String, to folder: String) async throws { try await tell("items_restore", ["folder": folder, "items": [item]]) }

    public func shelf(of folder: String?) async throws -> [Entry] { try await all("shelf_list", ["folder": folder]) }
    public func addBookmark(_ site: Site, to folder: String) async throws {
        try await tell("shelf_add", ["folder": folder, "group": nil, "links": [["title": site.title, "url": site.url, "kind": "auto"]]])
    }
    public func removeFromShelf(_ ids: [String]) async throws { try await tell("shelf_remove", ["ids": ids]) }
    public func restoreToShelf(_ ids: [String]) async throws { try await tell("shelf_restore", ["ids": ids]) }
    public func books() async throws -> [Book] { try await all("book_list") }

    /* ---------- boards ---------- */

    public func boards() async throws -> Boards { try await ask("board_list") }
    public func addBoard(_ name: String, in folder: String?) async throws -> Board { try await ask("board_create", ["name": name, "folder": folder]) }
    public func cards(on board: String?) async throws -> [Card] { try await all("card_list", ["folder": board, "trashed": false]) }

    /// Puts a card under the others, as the computer does.
    @discardableResult
    public func addCard(on board: String?, title: String, body: String = "", source: Source? = nil, art: [String: Any]? = nil) async throws -> Card {
        let y = try await cards(on: board).reduce(0) { max($0, $1.y + max(160, $1.h ?? 0) + 60) }
        return try await ask("card_create", [
            "folder": board, "parent": nil, "title": title, "body": body, "x": 0, "y": y, "color": nil, "w": nil, "h": nil, "art": art,
            "source": source.map { ["url": $0.url, "title": $0.title, "quote": $0.quote] },
        ])
    }
    /// Fails with `conflict` if the card was changed elsewhere since it was read.
    public func save(_ card: Card, title: String, body: String) async throws -> Card {
        try await ask("card_save", ["id": card.id, "rev": card.rev, "title": title, "body": body])
    }
    public func trash(card: String) async throws { try await tell("card_trash", ["id": card]) }
    public func restore(card: String) async throws { try await tell("card_restore", ["id": card]) }
    public func search(_ text: String) async throws -> [Hit] { try await ask("search", ["query": text]) }

    /// The parts of a file are as large as those of the computer.
    static let part = 512 * 1024
    public func addPicture(_ data: Data, name: String, mime: String, on board: String?) async throws {
        struct Begun: Decodable { let id: String }
        let file: Begun = try await ask("file_begin")
        for (n, from) in stride(from: 0, to: data.count, by: Self.part).enumerated() {
            let piece = data[data.startIndex + from ..< data.startIndex + min(from + Self.part, data.count)]
            try await tell("file_put", ["id": file.id, "part": n, "data": piece.base64EncodedString()])
        }
        try await addCard(on: board, title: "", art: ["kind": "media", "file": file.id, "name": name, "mime": mime, "bytes": data.count])
    }
    public func file(_ id: String, bytes: Int) async throws -> Data {
        struct Part: Decodable { let data: String }
        var out = Data()
        for n in 0... where out.count < bytes {
            let part: Part = try await ask("file_get", ["id": id, "part": n])
            guard let piece = Data(base64Encoded: part.data), !piece.isEmpty else { throw Failure("answer", "a file has a hole") }
            out += piece
            if out.count >= bytes { break }
        }
        return out
    }

    /* ---------- tasks and tabs put away ---------- */

    public func tasks(names: (board: String, tasks: String)) async throws -> [Todo] {
        let card: Card = try await ask("home", ["board": names.board, "tasks": names.tasks])
        return Todo.all(in: card.body)
    }
    /// Reads the card anew before every try, so a change made elsewhere is never lost.
    public func tick(_ task: Todo, names: (board: String, tasks: String)) async throws {
        for left in (0..<5).reversed() {
            let card: Card = try await ask("home", ["board": names.board, "tasks": names.tasks])
            do { _ = try await save(card, title: card.title, body: try task.ticked(in: card.body)); return } catch let e as Failure where e.code == "conflict" && left > 0 { continue }
        }
    }
    public func putAway(_ tabs: [Site]) async throws { let _: [Bool] = try await ask("archive_add", ["tabs": tabs.map { ["title": $0.title, "url": $0.url] }]) }
    public func putAway() async throws -> [Archived] { try await all("archive_list") }
    public func forget(archived id: String) async throws { try await tell("archive_remove", ["id": id]) }

    /* ---------- the computer ---------- */

    private func on<T: Sendable>(_ queue: DispatchQueue, _ work: @escaping @Sendable (Core) throws -> T) async throws -> T {
        try await withCheckedThrowingContinuation { done in queue.async { [core] in done.resume(with: Result { try work(core) }) } }
    }
    public func pair(_ code: String, as name: String) async throws -> Exchanged { try await on(way) { try $0.pair(code, as: name) } }
    public func exchange(with computer: String) async throws -> Exchanged { try await on(way) { try $0.exchange(with: computer) } }
    public func breakOff() { core.breakOff() }
    public func computers() async throws -> [Computer] { try await on(queue) { try $0.paired() } }
    public func forget(computer: String) async throws { try await on(queue) { try $0.forget(computer: computer) } }
    public func undoExchange() async throws -> Exchanged { try await on(queue) { try $0.undo() } }
}
