import Foundation

/// Answers like the core, but keeps everything in memory and encrypts nothing. For tests and pictures, never for a person's data.
public final class StandIn: Core, @unchecked Sendable {
    private let lock = NSLock()
    private var folders: [[String: Any]] = []
    private var boards: [[String: Any]] = []
    private var cards: [[String: Any]] = []
    private var shelf: [[String: Any]] = []
    private var archived: [[String: Any]] = []
    private var files: [String: [Data]] = [:]
    private var removed: [(folder: String, at: Int, item: [String: Any])] = []
    private var unshelved: [[String: Any]] = []
    public init() {}

    /* ---------- a made-up computer ---------- */

    /// What the computer on the other side does in a test.
    public struct Desk: Sendable {
        /// Requests, as JSON, that the next exchange does to the data here.
        public var brings: [String] = []
        /// What the next exchange tells besides. What it has added, it counts itself.
        public var tells = Exchanged(computer: "desk", name: "Desk")
        /// The code of the error with which every exchange ends.
        public var fails: String?
        /// It thinks, and says nothing.
        public var thinks = false
        /// How often somebody has called, and how the phone has called itself.
        public private(set) var calls = 0
        public private(set) var phone = ""
        mutating func called(_ name: String?) { calls += 1; phone = name ?? phone }
    }
    /// A code that the made-up computer takes. It takes no other.
    public static let code = "FNQ1.made-up"
    private var _desk = Desk()
    public var desk: Desk { get { lock.withLock { _desk } } set { lock.withLock { _desk = newValue } } }
    private var known: [Computer] = []
    private var runs = false, broken = false
    private var before: (folders: [[String: Any]], boards: [[String: Any]], cards: [[String: Any]], count: Int)?

    public func pair(_ code: String, as name: String) throws -> Exchanged {
        guard code.hasPrefix("FNQ1.") else { throw Failure("meet_bad_code") }
        return try meet(name, pairs: true, fails: code == Self.code ? nil : "meet_broken")
    }
    public func exchange(with computer: String) throws -> Exchanged {
        guard try paired().contains(where: { $0.id == computer }) else { throw Failure("not_found") }
        return try meet(nil, pairs: false, fails: nil)
    }
    private func meet(_ name: String?, pairs: Bool, fails: String?) throws -> Exchanged {
        try lock.withLock { if runs { throw Failure("meet_busy") }; (runs, broken) = (true, false); _desk.called(name) }
        defer { lock.withLock { runs = false } }
        while lock.withLock({ _desk.thinks && !broken }) { Thread.sleep(forTimeInterval: 0.01) }
        if lock.withLock({ broken }) { throw Failure("meet_broken_off") }
        if let code = fails ?? desk.fails { throw Failure(code) }
        let (things, brings) = lock.withLock { ((folders, boards, cards), _desk.brings) }
        for request in brings { _ = ask(request) }
        return lock.withLock {
            var done = _desk.tells
            done.added += brings.count
            if !brings.isEmpty { before = (things.0, things.1, things.2, brings.count) }
            (_desk.brings, _desk.tells) = ([], Desk().tells)
            known = [Computer(id: "desk", name: "Desk", seen: Int64(now))]
            return done
        }
    }
    /// As if the last exchange had been yesterday.
    public func longAgo() { lock.withLock { known = known.map { Computer(id: $0.id, name: $0.name, seen: $0.seen - 86_400_000) } } }
    public func breakOff() { lock.withLock { broken = true } }
    public func paired() throws -> [Computer] { lock.withLock { known } }
    public func forget(computer: String) throws { lock.withLock { known.removeAll { $0.id == computer } } }
    public func undo() throws -> Exchanged {
        try lock.withLock {
            guard let old = before else { throw Failure("not_found") }
            (folders, boards, cards, before) = (old.folders, old.boards, old.cards, nil)
            var done = Desk().tells
            done.removed = old.count
            return done
        }
    }

    /* ---------- requests ---------- */

    public func ask(_ request: String) -> String {
        lock.withLock {
            let answer: [String: Any]
            do {
                guard let r = try JSONSerialization.jsonObject(with: Data(request.utf8)) as? [String: Any], let op = r["op"] as? String else { throw Failure("invalid", "not a request") }
                answer = ["ok": try handle(op, r) ?? NSNull()]
            } catch let e as Failure { answer = ["error": ["code": e.code, "message": e.message]] } catch { answer = ["error": ["code": "invalid", "message": "\(error)"]] }
            return String(decoding: try! JSONSerialization.data(withJSONObject: answer), as: UTF8.self)
        }
    }

    private static let colors = Tint.allCases.map(\.rawValue)
    private func new() -> String { UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased() }
    private var now: Int { Int(Date.now.timeIntervalSince1970 * 1000) }

    private func handle(_ op: String, _ r: [String: Any]) throws -> Any? {
        func text(_ key: String) throws -> String { if let v = r[key] as? String { return v }; throw Failure("invalid", "\(op) needs \(key)") }
        func maybe(_ key: String) -> String? { r[key] as? String }
        func name(_ key: String) throws -> String {
            let v = try text(key).trimmingCharacters(in: .whitespacesAndNewlines)
            if v.isEmpty { throw Failure("invalid", "a name is missing") }
            return v
        }
        func at(_ list: [[String: Any]], _ id: String?) throws -> Int { if let i = list.firstIndex(where: { $0["id"] as? String == id }) { return i }; throw Failure("not_found") }
        func null(_ v: String?) -> Any { v ?? NSNull() }
        func page(_ key: String, _ list: [[String: Any]]) -> [String: Any] {
            // Small pages, so that whoever forgets to ask for the next one notices it.
            let from = r["offset"] as? Int ?? 0
            let piece = Array(list.dropFirst(from).prefix(5))
            return [key: piece, "next": from + piece.count < list.count ? from + piece.count : NSNull()]
        }
        func web(_ url: String) throws -> String { guard Address.isWeb(URL(string: url)) else { throw Failure("invalid", "not a web address") }; return url }
        func addItem(_ title: String, _ target: [String: Any]) throws -> Any? {
            let f = try at(folders, try text("folder"))
            var items = folders[f]["items"] as! [[String: Any]]
            if !items.contains(where: { NSDictionary(dictionary: $0["target"] as! [String: Any]).isEqual(to: target) }) { items.append(["id": new(), "title": title, "target": target]) }
            folders[f]["items"] = items
            return folders[f]
        }

        switch op {
        case "ping": return ["version": "stand-in"]
        case "folder_list": return page("folders", folders)
        case "folder_create":
            let parent = maybe("parent")
            if parent != nil { _ = try at(folders, parent) }
            var folder: [String: Any] = ["id": new(), "name": try name("name"), "color": Self.colors[folders.count % 9], "order": folders.count, "items": [[String: Any]](), "look": ["avatar": NSNull(), "cover": ["kind": "plain"]] as [String: Any]]
            if let parent { folder["parent"] = parent }
            folders.append(folder)
            return folder
        case "folder_update":
            let i = try at(folders, try text("id"))
            folders[i]["name"] = try name("name")
            folders[i]["color"] = try text("color")
            return folders[i]
        case "folder_look":
            let i = try at(folders, try text("id"))
            folders[i]["look"] = r["look"]
            return folders[i]
        case "folder_delete":
            let id = try text("id")
            let gone = folders.remove(at: try at(folders, id))
            for i in folders.indices where folders[i]["parent"] as? String == id { folders[i]["parent"] = gone["parent"] }
            for i in cards.indices where cards[i]["folder"] as? String == id { cards[i]["folder"] = NSNull() }
            for i in boards.indices where boards[i]["folder"] as? String == id { boards[i]["folder"] = NSNull() }
            shelf.removeAll { $0["folder"] as? String == id }
            return nil
        case "item_add_site":
            let url = try web(try text("url"))
            let title = try text("title")
            return try addItem(title.isEmpty ? Address.shown(URL(string: url)) : title, ["kind": "site", "url": url])
        case "item_add_window": return try addItem(try text("title"), ["kind": "window", "tabs": r["tabs"] ?? []])
        case "item_remove":
            let (folder, id) = (try text("folder"), try text("item"))
            let f = try at(folders, folder)
            var items = folders[f]["items"] as! [[String: Any]]
            let i = try at(items, id)
            removed.append((folder, i, items.remove(at: i)))
            folders[f]["items"] = items
            return folders[f]
        case "items_restore":
            let (folder, ids) = (try text("folder"), r["items"] as? [String] ?? [])
            let f = try at(folders, folder)
            var items = folders[f]["items"] as! [[String: Any]]
            for r in removed.reversed() where r.folder == folder && ids.contains(r.item["id"] as! String) { items.insert(r.item, at: min(r.at, items.count)) }
            removed.removeAll { $0.folder == folder && ids.contains($0.item["id"] as! String) }
            folders[f]["items"] = items
            return folders[f]
        case "shelf_list": return page("entries", shelf.filter { maybe("folder") == nil || $0["folder"] as? String == maybe("folder") })
        case "shelf_add":
            let folder = try text("folder")
            _ = try at(folders, folder)
            for link in r["links"] as? [[String: Any]] ?? [] {
                let url = try web(link["url"] as? String ?? "")
                if shelf.contains(where: { $0["folder"] as? String == folder && ($0["what"] as? [String: Any])?["url"] as? String == url }) { continue }
                shelf.append(["type": "thing", "id": new(), "folder": folder, "title": link["title"] ?? "", "order": shelf.count, "created": now, "what": ["kind": "bookmark", "url": url, "group": NSNull()] as [String: Any]])
            }
            return ["ids": [String](), "added": [Any](), "known": [Any](), "refused": 0]
        case "shelf_remove":
            let ids = r["ids"] as? [String] ?? []
            unshelved += shelf.filter { ids.contains($0["id"] as! String) }
            shelf.removeAll { ids.contains($0["id"] as! String) }
            return nil
        case "shelf_restore":
            let ids = r["ids"] as? [String] ?? []
            shelf += unshelved.filter { ids.contains($0["id"] as! String) }
            unshelved.removeAll { ids.contains($0["id"] as! String) }
            return nil
        case "book_list": return page("books", [])
        case "board_list":
            var counts: [String: Int] = [:]
            for c in cards where c["trashed"] as? Bool == false { counts[c["folder"] as? String ?? "", default: 0] += 1 }
            return ["boards": boards, "counts": counts]
        case "board_create":
            if maybe("folder") != nil { _ = try at(folders, maybe("folder")) }
            boards.append(["id": new(), "name": try name("name"), "color": Self.colors[boards.count % 9], "order": boards.count, "folder": null(maybe("folder"))])
            return boards.last
        case "home":
            if (try? at(boards, "home")) == nil { boards.append(["id": "home", "name": try name("board"), "color": "yellow", "order": boards.count, "folder": NSNull()]) }
            if let i = try? at(cards, "home-tasks") { return cards[i] }
            cards.append(card(id: "home-tasks", folder: "home", ["title": try name("tasks"), "body": "", "x": 0.0, "y": 0.0]))
            return cards.last
        case "card_list":
            let trashed = r["trashed"] as? Bool ?? false
            return page("cards", cards.filter { $0["trashed"] as? Bool == trashed && (trashed || $0["folder"] as? String == maybe("folder")) })
        case "card_create":
            if let folder = maybe("folder"), (try? at(folders, folder)) == nil { _ = try at(boards, folder) }
            cards.append(card(id: new(), folder: maybe("folder"), r))
            return cards.last
        case "card_save":
            let i = try at(cards, try text("id"))
            guard cards[i]["rev"] as? Int == r["rev"] as? Int else { throw Failure("conflict") }
            cards[i].merge(["rev": (cards[i]["rev"] as! Int) + 1, "title": try text("title"), "body": try text("body"), "updated": now]) { $1 }
            return cards[i]
        case "card_trash", "card_restore":
            let i = try at(cards, try text("id"))
            cards[i]["trashed"] = op == "card_trash"
            return cards[i]
        case "card_erase":
            let ids = r["ids"] as? [String] ?? []
            cards.removeAll { ids.contains($0["id"] as! String) }
            return nil
        case "card_arrange":
            for place in r["cards"] as? [[String: Any]] ?? [] { cards[try at(cards, place["id"] as? String)].merge(place) { old, new in new is NSNull ? old : new } }
            return nil
        case "search":
            let words = try text("query").lowercased().split(separator: " ")
            return cards.filter { c in c["trashed"] as? Bool == false && words.allSatisfy { w in "\(c["title"]!) \(c["body"]!) \((c["source"] as? [String: Any])?["quote"] ?? "")".lowercased().contains(w) } }
                .map { ["id": $0["id"]!, "folder": $0["folder"]!, "title": $0["title"]!, "snippet": $0["body"]!, "source": ($0["source"] as? [String: Any])?["title"] ?? NSNull()] }
        case "archive_add":
            let tabs = r["tabs"] as? [[String: Any]] ?? []
            for tab in tabs { archived.insert(["id": new(), "title": tab["title"] ?? "", "url": tab["url"] ?? "", "when": now], at: 0) }
            return tabs.map { _ in true }
        case "archive_list": return page("tabs", archived)
        case "archive_remove": archived.remove(at: try at(archived, try text("id"))); return nil
        case "file_begin": let id = new(); files[id] = []; return ["id": id]
        case "file_put":
            guard let data = Data(base64Encoded: try text("data")), files[try text("id")]?.count == r["part"] as? Int else { throw Failure("invalid", "parts come in their order") }
            files[try text("id")]!.append(data)
            return nil
        case "file_get":
            guard let parts = files[try text("id")], let n = r["part"] as? Int, parts.indices.contains(n) else { throw Failure("not_found") }
            return ["data": parts[n].base64EncodedString()]
        case "item_pick_app", "item_pick_file", "item_open", "shelf_open", "export": throw Failure("only_computer")
        default: throw Failure("invalid", "the stand-in does not know \(op)")
        }
    }
    private func card(id: String, folder: String?, _ r: [String: Any]) -> [String: Any] {
        var out: [String: Any] = ["id": id, "rev": 1, "folder": folder ?? NSNull(), "created": now, "updated": now, "trashed": false, "links": [Any]()]
        for (key, usual) in ["parent": NSNull(), "title": "", "body": "", "source": NSNull(), "x": 0.0, "y": 0.0, "w": NSNull(), "h": NSNull(), "layer": 0, "color": NSNull(), "art": NSNull(), "label": ""] as [String: Any] { out[key] = r[key] ?? usual }
        return out
    }
}

/// Makes stand-ins. A folder of a backup holds one made-up copy, and its code is `code`.
public struct StandInMaker: CoreMaker {
    public init() {}
    public var version: String { "stand-in" }
    public func newKey() throws -> Data { Data((0..<32).map { _ in UInt8.random(in: 0...255) }) }
    public func open(dir: URL, key: Data) throws -> Core {
        // The stand-in leaves a mark of its key, so that a wrong one is noticed as it is by the real core.
        let file = dir.appending(path: "data.fnq")
        if let old = try? Data(contentsOf: file) { guard old == key else { throw Failure("decrypt") } } else { try key.write(to: file) }
        return StandIn()
    }
    public func copies(dir: URL) throws -> [Copy] { [Copy(name: "fnq-made-up", made: Date(timeIntervalSince1970: 1_766_800_000), source: "Mac")] }
    public func takeCopy(snapshot: URL, parts: URL, code: String, into: URL) throws -> Taken {
        guard code == "code" else { throw Failure("wrong_code") }
        return Taken(key: Data(repeating: 7, count: 32), summary: "")
    }
}
