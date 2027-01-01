import Foundation

/// What somebody typed: an address or something to search for.
public enum Address {
    public static func search(_ text: String) -> URL {
        // Written like URLSearchParams on the computer.
        let kept = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789*-._ ")
        let q = text.addingPercentEncoding(withAllowedCharacters: kept)!.replacingOccurrences(of: " ", with: "+")
        return URL(string: "https://www.google.com/search?q=\(q)")!
    }

    /// `nil` for an empty field. Other schemes than the web's are searched for, so `javascript:` and `file:` never run.
    public static func read(_ typed: String) -> URL? {
        let text = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { return nil }
        return page(text) ?? search(text)
    }

    public static func isWeb(_ url: URL?) -> Bool { ["http", "https"].contains(url?.scheme?.lowercased()) && url?.host()?.isEmpty == false }

    private static func page(_ text: String) -> URL? {
        guard !text.contains(where: \.isWhitespace) else { return nil }
        if text.lowercased().hasPrefix("http://") || text.lowercased().hasPrefix("https://") { return URL(string: text).flatMap { isWeb($0) ? $0 : nil } }
        // The host ends where the path, the question or the anchor begins. A sign-in before it is somebody's trick.
        let host = text.prefix { !"/?#".contains($0) }
        guard !host.contains("@"), let near = kind(of: host) else { return nil }
        return URL(string: (near ? "http://" : "https://") + text).flatMap { isWeb($0) ? $0 : nil }
    }
    /// `true` for something in one's own network, which seldom has a certificate. `nil` if it is no host at all.
    private static func kind(of host: Substring) -> Bool? {
        let pieces = host.split(separator: ":", omittingEmptySubsequences: false)
        guard pieces.count <= 2, let name = pieces.first?.lowercased(), !name.isEmpty else { return nil }
        if pieces.count == 2 { guard let port = Int(pieces[1]), (1...65535).contains(port) else { return nil } }
        let labels = name.split(separator: ".", omittingEmptySubsequences: false)
        if labels.count == 4, labels.allSatisfy({ UInt8($0) != nil }) { return true }
        if name == "localhost" { return true }
        guard labels.count > 1, labels.allSatisfy({ !$0.isEmpty && $0.allSatisfy { $0.isLetter || $0.isNumber || $0 == "-" } }) else { return nil }
        let last = labels.last!
        guard last.count > 1, last.hasPrefix("xn--") || last.allSatisfy(\.isLetter) else { return nil }
        return last == "local"
    }

    /// The host as it stands in the bar. Letters of other alphabets are shown only if the whole name keeps to Russian ones,
    /// because `аpple.com` with a Russian `а` must not look like the real one.
    public static func shown(_ url: URL?) -> String {
        guard var host = url?.host(percentEncoded: true)?.lowercased() else { return "" }
        if host.hasPrefix("www.") { host.removeFirst(4) }
        let labels = host.split(separator: ".").map(String.init)
        guard labels.contains(where: { $0.hasPrefix("xn--") }) else { return host }
        let read = labels.map { $0.hasPrefix("xn--") ? Punycode.read(String($0.dropFirst(4))) : $0 }
        let russian = read.allSatisfy { $0?.unicodeScalars.allSatisfy { ("а"..."я").contains($0) || $0 == "ё" || ("0"..."9").contains($0) || $0 == "-" } ?? false }
        return russian ? read.compactMap { $0 }.joined(separator: ".") : host
    }
}

/// RFC 3492, reading only.
enum Punycode {
    static func read(_ text: String) -> String? {
        var out: [UnicodeScalar] = []
        var rest = Substring(text)
        if let dash = text.lastIndex(of: "-") { out = Array(text[..<dash].unicodeScalars); rest = text[text.index(after: dash)...] }
        guard out.allSatisfy(\.isASCII) else { return nil }
        var (n, i, bias, first) = (128, 0, 72, true)
        var digits = rest.utf8.makeIterator()
        while let next = digits.next() {
            var digit = Optional(next)
            let old = i
            var (w, k) = (1, 36)
            while true {
                let value: Int
                switch digit {
                case let d? where (97...122).contains(d): value = Int(d) - 97
                case let d? where (48...57).contains(d): value = Int(d) - 22
                default: return nil
                }
                let (step, over) = value.multipliedReportingOverflow(by: w)
                if over || step > Int(Int32.max) - i { return nil }
                i += step
                let t = min(26, max(1, k - bias))
                if value < t { break }
                w *= 36 - t
                if w > Int(Int32.max) { return nil }
                k += 36
                digit = digits.next()
            }
            let count = out.count + 1
            var delta = first ? (i - old) / 700 : (i - old) / 2
            first = false
            delta += delta / count
            var turns = 0
            while delta > 455 { delta /= 35; turns += 36 }
            bias = turns + 36 * delta / (delta + 38)
            n += i / count
            i %= count
            guard let letter = UnicodeScalar(n) else { return nil }
            out.insert(letter, at: i)
            i += 1
        }
        return String(String.UnicodeScalarView(out))
    }
}
