import Foundation

/// Lists in the language of Adblock Plus, as rules of WebKit (`WKContentRuleList`).
/// WebKit can do less: no alternatives in a pattern, no rules for headers or for what a page answers. Lines that it cannot do are left out.
public struct Rule: Equatable, Sendable {
    public enum Kind: String, CaseIterable, Sendable { case image, style = "style-sheet", script, font, raw, svg = "svg-document", media, frame }
    enum Party: Sendable { case any, third, first }

    /// WebKit's `url-filter`.
    public let filter: String
    /// The whole pattern was `||host^`.
    public let host: String?
    /// The longest piece that stands in every address that fits.
    let token: String
    public let allows: Bool
    /// `nil` is everything except the page itself.
    public let kinds: Set<Kind>?
    let party: Party
    /// Only on pages of these hosts, or on all but these. One of the two is empty.
    let on: [String]
    let notOn: [String]
    let exact: Bool
}

public struct Hiding: Equatable, Sendable {
    public let selector: String
    let on: [String]
    var notOn: [String]
}

public struct Lists: Sendable {
    public private(set) var blocks: [Rule] = []
    public private(set) var allows: [Rule] = []
    public private(set) var hidings: [Hiding] = []
    /// Pages on which nothing is blocked, on which nothing is hidden, and on which only what names the page is hidden.
    private(set) var free: [String] = [], shown: [String] = [], plain: [String] = []
    private var unhidden: [String: [String]] = [:]
    private var unhiddenEverywhere: Set<String> = []
    public private(set) var left = 0

    public init(_ texts: [String]) {
        for text in texts { for line in text.split(whereSeparator: \.isNewline) { read(line) } }
        hidings = hidings.compactMap { h in
            if unhiddenEverywhere.contains(h.selector) { return nil }
            guard let not = unhidden[h.selector] else { return h }
            if h.on.isEmpty { return Hiding(selector: h.selector, on: [], notOn: h.notOn + not) }
            let on = h.on.filter { !not.contains($0) }
            return on.isEmpty ? nil : Hiding(selector: h.selector, on: on, notOn: [])
        }
    }

    /* ---------- reading ---------- */

    private mutating func read(_ whole: Substring) {
        let line = whole.trimmingCharacters(in: .whitespaces)
        if line.isEmpty || line.hasPrefix("!") || line.hasPrefix("[Adblock") { return }
        if let mark = line.firstRange(of: /#@?[?$%]?#/) {
            switch line[mark] {
            case "##": hide(line[..<mark.lowerBound], String(line[mark.upperBound...]), show: false)
            case "#@#": hide(line[..<mark.lowerBound], String(line[mark.upperBound...]), show: true)
            default: left += 1
            }
            return
        }
        if !network(line) { left += 1 }
    }

    private static let foreign = [":-abp-", ":has-text(", ":contains(", ":xpath(", ":matches-", ":upward(", ":style(", ":remove(", ":min-text", ":others(", ":watch-", "^", "+js("]
    private mutating func hide(_ domains: Substring, _ selector: String, show: Bool) {
        guard selector.allSatisfy(\.isASCII), !selector.isEmpty, !selector.contains("{"), !Self.foreign.contains(where: { $0 == "^" ? selector.hasPrefix($0) : selector.contains($0) }) else { left += 1; return }
        guard let (on, not) = Self.hosts(domains, by: ",") else { left += 1; return }
        if show {
            if on.isEmpty { unhiddenEverywhere.insert(selector) } else { unhidden[selector, default: []] += on }
        } else { hidings.append(Hiding(selector: selector, on: on, notOn: on.isEmpty ? not : [])) }
    }

    /// `nil` if the rule cannot be said for WebKit. It knows either "only here" or "everywhere but here".
    private static func hosts(_ text: Substring, by mark: Character) -> (on: [String], not: [String])? {
        var (on, not, lost) = ([String](), [String](), false)
        for piece in text.split(separator: mark) {
            let away = piece.hasPrefix("~")
            let host = (away ? piece.dropFirst() : piece).lowercased()
            guard !host.isEmpty, host.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || ".-_".contains($0)) }), !host.hasSuffix(".") else {
                if away { return nil }
                lost = true
                continue
            }
            if away { not.append(host) } else { on.append(host) }
        }
        if on.isEmpty { return lost ? nil : ([], not) }
        // "On a.com but not on b.a.com" cannot be said.
        if not.contains(where: { n in on.contains { n.hasSuffix(".\($0)") } }) { return nil }
        return (on, [])
    }

    private static let kindNames: [String: Set<Rule.Kind>] = [
        "script": [.script], "image": [.image], "stylesheet": [.style], "font": [.font], "media": [.media], "object": [.media],
        "xmlhttprequest": [.raw], "websocket": [.raw], "ping": [.raw], "other": [.raw, .svg], "subdocument": [.frame],
    ]
    private static let regular = Set(Rule.Kind.allCases)

    private mutating func network(_ line: String) -> Bool {
        var text = Substring(line)
        let allows = text.hasPrefix("@@")
        if allows { text = text.dropFirst(2) }
        guard text.allSatisfy(\.isASCII) else { return false }
        var (kinds, not, party, exact) = (Set<Rule.Kind>(), Set<Rule.Kind>(), Rule.Party.any, false)
        var (on, notOn) = ([String](), [String]())
        var page: Set<String> = []
        // The `$` of the options is the last one, and a name follows it.
        if let dollar = text.lastIndex(of: "$"), text[text.index(after: dollar)...].first.map({ $0.isLetter || $0 == "~" }) == true, !(text.hasPrefix("/") && text.hasSuffix("/")) {
            for option in text[text.index(after: dollar)...].split(separator: ",") {
                let away = option.hasPrefix("~")
                let name = String(away ? option.dropFirst() : option)
                if let kind = Self.kindNames[name] { if away { not.formUnion(kind) } else { kinds.formUnion(kind) } }
                else if name == "third-party" { party = away ? .first : .third }
                else if name == "match-case" { exact = true }
                else if name.hasPrefix("domain=") {
                    guard let hosts = Self.hosts(Substring(name.dropFirst(7)), by: "|") else { return false }
                    (on, notOn) = hosts
                }
                else if ["document", "elemhide", "generichide"].contains(name), allows, !away { page.insert(name) }
                else if name == "popup", !kinds.isEmpty || option != text[text.index(after: dollar)...] { continue }
                else { return false }
            }
            text = text[..<dollar]
        }
        if !page.isEmpty {
            guard let host = Self.host(text) else { return false }
            if page.contains("document") { free.append(host) } else if page.contains("elemhide") { shown.append(host) } else { plain.append(host) }
            if kinds.isEmpty { return true }
        }
        let which = kinds.isEmpty ? (not.isEmpty ? nil : Self.regular.subtracting(not)) : kinds.subtracting(not)
        if which?.isEmpty == true { return false }
        guard let (filter, token) = Self.pattern(text) else { return false }
        // A rule without a word in it would stop everything. Those that name pages may do that.
        if token.count < 3, on.isEmpty { return false }
        let rule = Rule(filter: filter, host: Self.host(text), token: token, allows: allows, kinds: which, party: party, on: on, notOn: notOn, exact: exact)
        if allows { self.allows.append(rule) } else { blocks.append(rule) }
        return true
    }

    /// The host of `||host^` or `||host`.
    private static func host(_ text: Substring) -> String? {
        guard text.hasPrefix("||") else { return nil }
        var rest = text.dropFirst(2)
        if rest.hasSuffix("^") { rest = rest.dropLast() } else if rest.hasSuffix("^|") { rest = rest.dropLast(2) } else { return nil }
        guard rest.contains("."), rest.allSatisfy({ $0.isLetter || $0.isNumber || ".-_".contains($0) }) else { return nil }
        return rest.lowercased()
    }

    static func pattern(_ text: Substring) -> (filter: String, token: String)? {
        if text.count > 1, text.hasPrefix("/"), text.hasSuffix("/") { return nil }
        if let host = host(text) { return ("^[a-z]+://([^/:]+\\.)?\(escape(host))[/:]", host) }
        var rest = text
        var filter = ""
        if rest.hasPrefix("||") { rest = rest.dropFirst(2); filter = "^[a-z]+://([^/:]+\\.)?" } else if rest.hasPrefix("|") { rest = rest.dropFirst(); filter = "^" }
        var end = ""
        if rest.hasSuffix("|") { rest = rest.dropLast(); end = "$" }
        // A star at the ends says nothing, unless the beginning or the end is named.
        if filter.isEmpty { while rest.hasPrefix("*") { rest = rest.dropFirst() } }
        if end.isEmpty { while rest.hasSuffix("*") { rest = rest.dropLast() } }
        guard !rest.contains("|") else { return nil }
        if end.isEmpty, rest.hasSuffix("^") { rest = rest.dropLast(); end = "([^a-zA-Z0-9_.%-].*)?$" }
        for c in rest {
            switch c {
            case "*": if !filter.hasSuffix(".*") { filter += ".*" }
            case "^": filter += "[^a-zA-Z0-9_.%-]"
            default: filter += escape(String(c))
            }
        }
        let token = rest.split { $0 == "*" || $0 == "^" }.max { $0.count < $1.count } ?? ""
        return filter.isEmpty ? (".*", "") : (filter + end, token.lowercased())
    }
    private static func escape(_ text: String) -> String {
        var out = ""
        for c in text { if "\\.+?{}()[]$^|*".contains(c) { out.append("\\") }; out.append(c) }
        return out
    }

    /* ---------- for WebKit ---------- */

    private static func json(_ value: Any) -> String { String(decoding: try! JSONSerialization.data(withJSONObject: value, options: [.sortedKeys, .withoutEscapingSlashes]), as: UTF8.self) }
    private static func trigger(_ rule: Rule, kinds: [String], frames: Bool = false) -> [String: Any] {
        var out: [String: Any] = ["url-filter": rule.filter, "resource-type": kinds]
        if frames { out["load-context"] = ["child-frame"] }
        if rule.exact { out["url-filter-is-case-sensitive"] = true }
        switch rule.party { case .third: out["load-type"] = ["third-party"]; case .first: out["load-type"] = ["first-party"]; case .any: break }
        if !rule.on.isEmpty { out["if-domain"] = rule.on.map { "*\($0)" } } else if !rule.notOn.isEmpty { out["unless-domain"] = rule.notOn.map { "*\($0)" } }
        return out
    }
    private static let small = Rule.Kind.allCases.filter { $0 != .frame }.map(\.rawValue)
    private static func pass(_ hosts: [String]) -> [String] {
        hosts.isEmpty ? [] : [json(["trigger": ["url-filter": ".*", "if-domain": hosts.map { "*\($0)" }], "action": ["type": "ignore-previous-rules"]])]
    }
    private func list(_ kinds: (Rule) -> [String]?, frames: Bool) -> String {
        let written = (blocks + allows).compactMap { rule in
            kinds(rule).map { Self.json(["trigger": Self.trigger(rule, kinds: $0, frames: frames), "action": ["type": rule.allows ? "ignore-previous-rules" : "block"]]) }
        }
        return "[" + (written + Self.pass(free)).joined(separator: ",\n") + "]"
    }
    /// What pages load. The page itself is never blocked: the person has asked for it.
    public var net: String {
        list({ rule in
            guard let kinds = rule.kinds else { return Self.small }
            let some = kinds.subtracting([.frame]).map(\.rawValue).sorted()
            return some.isEmpty ? nil : some
        }, frames: false)
    }
    /// Pages inside pages. WebKit calls them documents like the page itself, so they need rules of their own.
    public var frames: String { list({ $0.kinds.map { $0.contains(.frame) } ?? ($0.host != nil || $0.allows) ? ["document"] : nil }, frames: true) }
    public var hiding: String {
        func rule(_ selector: String, _ more: [String: Any]) -> String { Self.json(["trigger": ["url-filter": ".*"].merging(more) { $1 }, "action": ["type": "css-display-none", "selector": selector]]) }
        let everywhere = hidings.filter { $0.on.isEmpty && $0.notOn.isEmpty }.map(\.selector)
        // One rule for many selectors. A single one that WebKit cannot read would lose its neighbours, so they are not too many.
        var out = stride(from: 0, to: everywhere.count, by: 40).map { rule(everywhere[$0 ..< min($0 + 40, everywhere.count)].joined(separator: ", "), [:]) }
        out += hidings.filter { $0.on.isEmpty && !$0.notOn.isEmpty }.map { rule($0.selector, ["unless-domain": $0.notOn.map { "*\($0)" }]) }
        out += Self.pass(plain)
        // All selectors for the same pages make one rule.
        var (order, by) = ([[String]](), [[String]: [String]]())
        for h in hidings where !h.on.isEmpty { if by[h.on] == nil { order.append(h.on) }; by[h.on, default: []].append(h.selector) }
        for on in order {
            let all = by[on]!
            out += stride(from: 0, to: all.count, by: 40).map { rule(all[$0 ..< min($0 + 40, all.count)].joined(separator: ", "), ["if-domain": on.map { "*\($0)" }]) }
        }
        return "[" + (out + Self.pass(shown + free)).joined(separator: ",\n") + "]"
    }
}

/// Tells whether a rule names an address, by the same rules that WebKit has got. So a picture that is merely missing is not counted as blocked.
public final class Matcher: @unchecked Sendable {
    private let lists: Lists
    private var hosts: [String: [Int]] = [:]
    private var others: [Int] = []
    private var made: [String: NSRegularExpression] = [:]
    private let lock = NSLock()

    public init(_ lists: Lists) {
        self.lists = lists
        for (i, rule) in lists.blocks.enumerated() { if let host = rule.host { hosts[host, default: []].append(i) } else { others.append(i) } }
    }

    public func blocks(_ address: String, kind: Rule.Kind, on page: URL?) -> Bool {
        guard address.utf8.count < 20_000, let host = URL(string: address)?.host()?.lowercased(), let here = page?.host()?.lowercased() else { return false }
        if lists.free.contains(where: { Self.lies(here, in: $0) }) { return false }
        let low = address.lowercased()
        let third = Self.owner(host) != Self.owner(here)
        func fits(_ rule: Rule) -> Bool {
            if let kinds = rule.kinds, !kinds.contains(kind) { return false }
            switch rule.party { case .third: if !third { return false }; case .first: if third { return false }; case .any: break }
            if !rule.on.isEmpty, !rule.on.contains(where: { Self.lies(here, in: $0) }) { return false }
            if rule.notOn.contains(where: { Self.lies(here, in: $0) }) { return false }
            if let own = rule.host { return Self.lies(host, in: own) }
            guard low.contains(rule.token), let pattern = regex(rule) else { return false }
            return pattern.firstMatch(in: address, range: NSRange(address.startIndex..., in: address)) != nil
        }
        var part = Substring(host)
        var found = false
        while !found {
            if let some = hosts[String(part)] { found = some.contains { fits(lists.blocks[$0]) } }
            guard let dot = part.firstIndex(of: ".") else { break }
            part = part[part.index(after: dot)...]
        }
        if !found { found = others.contains { fits(lists.blocks[$0]) } }
        return found && !lists.allows.contains(where: fits)
    }
    private func regex(_ rule: Rule) -> NSRegularExpression? {
        lock.withLock {
            let name = rule.exact ? "=\(rule.filter)" : rule.filter
            if let known = made[name] { return known }
            let new = try? NSRegularExpression(pattern: rule.filter, options: rule.exact ? [] : [.caseInsensitive])
            made[name] = new
            return new
        }
    }
    static func lies(_ host: String, in domain: String) -> Bool { host == domain || host.hasSuffix(".\(domain)") }
    /// The part of a host that somebody owns: good enough for telling one's own from foreign.
    static func owner(_ host: String) -> String {
        let labels = host.split(separator: ".")
        if labels.count < 3 || labels.allSatisfy({ UInt8($0) != nil }) { return host }
        let short = labels[labels.count - 2].count <= 3 && labels.last!.count == 2
        return labels.suffix(short ? 3 : 2).joined(separator: ".")
    }
}
