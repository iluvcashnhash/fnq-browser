import Foundation

/// Reads what the core answers. A kind that this version does not know becomes `other`, so that newer data of the computer never breaks a list.
public enum Tint: String, Codable, CaseIterable, Sendable {
    case pink, purple, blue, cyan, green, yellow, orange, red, grey
    public init(from decoder: Decoder) throws {
        self = Tint(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .grey
    }
}

public struct Folder: Decodable, Identifiable, Equatable, Sendable {
    public let id: String
    public var name: String
    public var color: Tint
    public var order: Int
    public var items: [Item]
    public var look: Look?
    public var parent: String?
}

public struct Look: Decodable, Equatable, Sendable {
    public var avatar: Avatar?
    public var cover: Cover
}

public enum Avatar: Decodable, Equatable, Sendable {
    case sign(String), emoji(String), picture(file: String, mime: String, bytes: Int), other
    private enum Key: CodingKey { case kind, name, text, file, mime, bytes }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        switch try c.decode(String.self, forKey: .kind) {
        case "sign": self = .sign(try c.decode(String.self, forKey: .name))
        case "emoji": self = .emoji(try c.decode(String.self, forKey: .text))
        case "picture": self = .picture(file: try c.decode(String.self, forKey: .file), mime: try c.decodeIfPresent(String.self, forKey: .mime) ?? "", bytes: try c.decode(Int.self, forKey: .bytes))
        default: self = .other
        }
    }
}

public enum Cover: Decodable, Equatable, Sendable {
    case plain, tint, solid, picture(file: String, mime: String, bytes: Int)
    private enum Key: CodingKey { case kind, file, mime, bytes }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        switch try c.decode(String.self, forKey: .kind) {
        case "tint": self = .tint
        case "solid": self = .solid
        case "picture": self = .picture(file: try c.decode(String.self, forKey: .file), mime: try c.decodeIfPresent(String.self, forKey: .mime) ?? "", bytes: try c.decode(Int.self, forKey: .bytes))
        default: self = .plain
        }
    }
}

public struct Site: Codable, Equatable, Hashable, Sendable {
    public var title: String
    public var url: String
    public init(title: String, url: String) { (self.title, self.url) = (title, url) }
}

public struct Item: Decodable, Identifiable, Equatable, Sendable {
    public let id: String
    public var title: String
    public var target: Target
}

public enum Target: Decodable, Equatable, Sendable {
    case site(String), search(String), window([Site]), book(String)
    /// Apps, files and films of the computer, and whatever comes later.
    case computer(String)
    private enum Key: CodingKey { case kind, url, query, tabs, book }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        let kind = try c.decode(String.self, forKey: .kind)
        switch kind {
        case "site": self = .site(try c.decode(String.self, forKey: .url))
        case "search": self = .search(try c.decode(String.self, forKey: .query))
        case "window": self = .window(try c.decode([Site].self, forKey: .tabs))
        case "book": self = .book(try c.decode(String.self, forKey: .book))
        default: self = .computer(kind)
        }
    }
}

public struct Board: Decodable, Identifiable, Equatable, Sendable {
    public let id: String
    public var name: String
    public var color: Tint
    public var order: Int
    public var folder: String?
}

public struct Boards: Decodable, Equatable, Sendable {
    public var boards: [Board]
    /// How many cards lie on a board or in a folder. The shared board is the empty text.
    public var counts: [String: Int]
    public init(boards: [Board] = [], counts: [String: Int] = [:]) { (self.boards, self.counts) = (boards, counts) }
}

public struct Source: Codable, Equatable, Sendable {
    public var url: String
    public var title: String
    public var quote: String
    public init(url: String, title: String, quote: String) { (self.url, self.title, self.quote) = (url, title, quote) }
}

public struct Card: Decodable, Identifiable, Equatable, Sendable {
    public let id: String
    public var rev: Int
    public var folder: String?
    public var title: String
    public var body: String
    public var source: Source?
    public var x: Double
    public var y: Double
    public var h: Double?
    public var color: Tint?
    public var art: Art?
    public var created: Int
    public var updated: Int
    /// It lies in the trash.
    public var trashed: Bool?
}

public struct Art: Decodable, Equatable, Sendable {
    public var kind: String
    public var file: String?
    public var name: String?
    public var mime: String?
    public var bytes: Int?
}

/// What lies on the shelf of a folder besides its items.
public enum Entry: Decodable, Identifiable, Equatable, Sendable {
    case group(Group), thing(Thing)
    public struct Group: Decodable, Equatable, Sendable { public let id, folder, name: String }
    public struct Thing: Decodable, Identifiable, Equatable, Sendable {
        public let id, folder, title: String
        public let what: What
    }
    public struct What: Decodable, Equatable, Sendable {
        public let kind: String
        public let url: String?
        public let group: String?
    }
    public var id: String { switch self { case .group(let g): g.id; case .thing(let t): t.id } }
    private enum Key: CodingKey { case type }
    public init(from decoder: Decoder) throws {
        switch try decoder.container(keyedBy: Key.self).decode(String.self, forKey: .type) {
        case "group": self = .group(try Group(from: decoder))
        case "thing": self = .thing(try Thing(from: decoder))
        case let type: throw Failure("newer", "an entry of the kind \(type)")
        }
    }
}

public struct Book: Decodable, Identifiable, Equatable, Sendable {
    public let id, title: String
    public let done: Double?
}

public struct Hit: Decodable, Identifiable, Equatable, Sendable {
    public let id: String
    public let folder: String?
    public let title, snippet: String
    public let source: String?
}

public struct Archived: Decodable, Identifiable, Equatable, Sendable {
    public let id, title, url: String
    public let when: Int
}
