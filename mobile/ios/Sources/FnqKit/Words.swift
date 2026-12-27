import Foundation

/// The words of the interface: first the phone's own, then those it shares with the computer.
public struct Words: Sendable {
    public let language: String
    private let own: [String: [String]]
    private let shared: [String: String]

    /// The languages of the app in the order of the person decide. Anything but Russian becomes English.
    public init(_ language: String = Bundle.main.preferredLocalizations.first ?? "en") {
        let known = language.hasPrefix("ru") ? "ru" : "en"
        self.language = known
        struct Message: Decodable { let message: String }
        func read<T: Decodable>(_ dir: String, _ type: T.Type) -> T? {
            Bundle.module.url(forResource: known, withExtension: "json", subdirectory: dir).flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONDecoder().decode(T.self, from: $0) }
        }
        own = (read("words", [String: Forms].self) ?? [:]).mapValues(\.all)
        shared = (read("shared", [String: Message].self) ?? [:]).mapValues(\.message)
    }
    /// One text, or its forms for numbers.
    struct Forms: Decodable {
        let all: [String]
        init(from decoder: Decoder) throws {
            let c = try decoder.singleValueContainer()
            all = try (try? c.decode([String].self)) ?? [c.decode(String.self)]
        }
    }
    public func has(_ key: String) -> Bool { own[key] != nil || shared[key] != nil }
    public var ownKeys: [String: Int] { own.mapValues(\.count) }

    /// `$1` in the text becomes the first argument.
    public func callAsFunction(_ key: String, _ with: String...) -> String { fill(own[key]?.first ?? shared[key] ?? key, with) }
    /// `n` things: `$1` is the number.
    public func count(_ key: String, _ n: Int) -> String {
        guard let forms = own[key] else { return "\(n) \(key)" }
        let at: Int
        if language == "ru" {
            let (tens, ones) = (n % 100, n % 10)
            at = (11...14).contains(tens) ? 2 : ones == 1 ? 0 : (2...4).contains(ones) ? 1 : 2
        } else { at = n == 1 ? 0 : 1 }
        return fill(forms[min(at, forms.count - 1)], [n.formatted(.number.locale(Locale(identifier: language)))])
    }
    private func fill(_ text: String, _ with: [String]) -> String {
        var out = text
        for (i, value) in with.enumerated().reversed() { out = out.replacingOccurrences(of: "$\(i + 1)", with: value) }
        return out
    }
}

public enum Shared {
    /// A file that `tools/shared.sh` has brought from `extension/`.
    public static func file(_ name: String) -> Data {
        guard let url = Bundle.module.url(forResource: name, withExtension: nil, subdirectory: "shared"), let data = try? Data(contentsOf: url) else {
            fatalError("tools/shared.sh has not run: \(name) is missing")
        }
        return data
    }
}
