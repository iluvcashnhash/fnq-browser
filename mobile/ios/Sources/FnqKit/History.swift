import Foundation

public struct Visit: Codable, Identifiable, Equatable, Sendable {
    public let id: Int
    public let url: String
    public var title: String
    public let when: Date
}

/// Pages that were open. It stays on the phone, sealed, and is never exchanged.
public struct History: Codable, Equatable, Sendable {
    static let most = 20_000
    public private(set) var visits: [Visit] = []
    private var next = 0
    public init() {}

    public mutating func add(_ url: String, title: String, at now: Date = .now) {
        guard Address.isWeb(URL(string: url)) else { return }
        // Loading the same page again is not a new visit.
        if let last = visits.last, last.url == url { if !title.isEmpty { visits[visits.count - 1].title = title }; return }
        visits.append(Visit(id: next, url: url, title: title, when: now))
        next += 1
        if visits.count > Self.most { visits.removeFirst(visits.count - Self.most) }
    }
    /// The title of the page that was opened last, which may come later than the page.
    public mutating func name(_ url: String, _ title: String) { if !title.isEmpty, let last = visits.last, last.url == url { visits[visits.count - 1].title = title } }
    public mutating func remove(_ ids: Set<Int>) { visits.removeAll { ids.contains($0.id) } }
    public mutating func clear(since: Date = .distantPast) { visits.removeAll { $0.when >= since } }

    /// The newest first, every address once. All words have to be there.
    public func find(_ text: String, most: Int = 200) -> [Visit] {
        let words = text.lowercased().split(whereSeparator: \.isWhitespace)
        var (out, seen) = ([Visit](), Set<String>())
        for visit in visits.reversed() where out.count < most {
            let (title, url) = (visit.title.lowercased(), visit.url.lowercased())
            if words.allSatisfy({ title.contains($0) || url.contains($0) }), seen.insert(visit.url).inserted { out.append(visit) }
        }
        return out
    }
}
