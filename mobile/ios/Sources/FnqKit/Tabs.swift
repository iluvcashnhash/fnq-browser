import Foundation

public struct Tab: Codable, Identifiable, Equatable, Sendable {
    public let id: String
    /// The folder it belongs to. A private tab belongs to none.
    public var folder: String?
    public var title: String
    public var url: String
    public var used: Date
    public let isPrivate: Bool
    public var name: String { title.isEmpty ? (Address.shown(URL(string: url)).isEmpty ? url : Address.shown(URL(string: url))) : title }
}

/// Which tabs are open. What they show belongs to the browser.
public struct Tabs: Codable, Equatable, Sendable {
    public private(set) var all: [Tab] = []
    public private(set) var current: String?
    public init() {}

    public var now: Tab? { all.first { $0.id == current } }
    public var hasPrivate: Bool { all.contains(where: \.isPrivate) }
    public subscript(id: String?) -> Tab? { all.first { $0.id == id } }

    /// The tabs of a folder, or those without one.
    public func of(_ folder: String?) -> [Tab] { all.filter { !$0.isPrivate && $0.folder == folder } }
    public var privates: [Tab] { all.filter(\.isPrivate) }
    /// Those that one sees together with this one.
    public func beside(_ tab: Tab) -> [Tab] { tab.isPrivate ? privates : of(tab.folder) }
    public func latest(of folder: String?) -> Tab? { of(folder).max { $0.used < $1.used } }

    /// `from` is the tab whose link it was: the new one stands next to it, in the same folder, and private if that one is.
    @discardableResult
    public mutating func open(_ url: String, title: String = "", folder: String? = nil, isPrivate: Bool = false, from: String? = nil, behind: Bool = false, at now: Date = .now) -> Tab {
        let parent = self[from]
        let hidden = parent?.isPrivate ?? isPrivate
        let tab = Tab(id: UUID().uuidString, folder: hidden ? nil : parent?.folder ?? folder, title: title, url: url, used: now, isPrivate: hidden)
        all.insert(tab, at: all.firstIndex { $0.id == from }.map { $0 + 1 } ?? all.count)
        if !behind { current = tab.id }
        return tab
    }
    public mutating func select(_ id: String?, at now: Date = .now) {
        guard let id, let i = all.firstIndex(where: { $0.id == id }) else { current = nil; return }
        all[i].used = now
        current = id
    }
    public mutating func shows(_ id: String, url: String, title: String) {
        guard let i = all.firstIndex(where: { $0.id == id }) else { return }
        (all[i].url, all[i].title) = (url, title)
    }
    /// A private tab stays out of folders.
    public mutating func move(_ id: String, to folder: String?) {
        guard let i = all.firstIndex(where: { $0.id == id }), !all[i].isPrivate else { return }
        all[i].folder = folder
    }
    /// The tabs of a folder that is gone lie outside of folders.
    public mutating func forget(folder: String) { for i in all.indices where all[i].folder == folder { all[i].folder = nil } }

    /// Answers whether that was the last private one, so that everything they knew can go.
    @discardableResult
    public mutating func close(_ ids: [String]) -> Bool {
        let had = hasPrivate
        all.removeAll { ids.contains($0.id) }
        if now == nil { current = nil }
        return had && !hasPrivate
    }
    /// What may be written: nothing of private tabs, not even that there were any.
    public var kept: Tabs {
        var out = self
        out.close(privates.map(\.id))
        return out
    }
}

/// Where the person is, and where "back" leads.
public enum Place: Codable, Hashable, Sendable {
    case home, page(String), folder(String), board(String?), tabs(String?), privates, link
}
public struct Trail: Equatable, Sendable {
    public private(set) var places: [Place] = [.home]
    public init() {}
    public var now: Place { places.last! }
    public var canGoBack: Bool { places.count > 1 }
    public mutating func go(_ place: Place) {
        if place == .home { places = [.home]; return }
        if place == now { return }
        // Going back and forth between two places does not make the way longer.
        if places.count > 1, places[places.count - 2] == place { places.removeLast() } else { places.append(place) }
        if places.count > 50 { places.remove(at: 1) }
    }
    /// Puts something else in the place of where one is, as for a neighbour.
    public mutating func swap(_ place: Place) { if places.count > 1 { places.removeLast() }; go(place) }
    public mutating func back() { if canGoBack { places.removeLast() } }
    /// Takes out what is gone, such as a closed tab.
    public mutating func drop(_ gone: (Place) -> Bool) {
        var out: [Place] = []
        for place in places where place == .home || !gone(place) { if out.last != place { out.append(place) } }
        places = out
    }
}
