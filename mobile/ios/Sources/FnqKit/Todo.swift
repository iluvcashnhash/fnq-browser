import Foundation

/// A line of the card with today's tasks: a Markdown checklist, with `📅 2026-12-27` at the end if it has a day.
/// The same rules as in `extension/lib/tasks.js`.
public struct Todo: Equatable, Identifiable, Sendable {
    public let at: Int
    public let line: String
    public let text: String
    public let done: Bool
    public let day: String?
    public var id: String { "\(at) \(line)" }

    private static func parts(_ line: String) -> (String, String, String, String)? {
        guard let m = line.wholeMatch(of: /(\s*[-*] \[)([ xXхХ])(\] )(.*)/) else { return nil }
        return (String(m.1), String(m.2), String(m.3), String(m.4))
    }
    public static func all(in body: String) -> [Todo] {
        body.components(separatedBy: "\n").enumerated().compactMap { at, line in
            guard let (_, mark, _, rest) = parts(line) else { return nil }
            let dated = rest.firstMatch(of: /(?:^|\s+)📅\s*(\d{4}-\d\d-\d\d)\s*$/)
            return Todo(at: at, line: line, text: dated.map { String(rest[..<$0.range.lowerBound]) } ?? rest, done: mark != " ", day: dated.map { String($0.1) })
        }
    }
    /// Those that are open now, with what was left from earlier days.
    public static func open(_ tasks: [Todo], today: String) -> [Todo] { tasks.filter { !$0.done && ($0.day ?? "") <= today } }
    public static func today(_ now: Date = .now, _ calendar: Calendar = Calendar(identifier: .gregorian)) -> String {
        let d = calendar.dateComponents([.year, .month, .day], from: now)
        return String(format: "%04d-%02d-%02d", d.year!, d.month!, d.day!)
    }

    func ticked(in body: String) throws -> String {
        var lines = body.components(separatedBy: "\n")
        guard let now = lines.indices.contains(at) && lines[at] == line ? at : lines.firstIndex(of: line), let (begin, _, end, rest) = Self.parts(line) else {
            throw Failure("not_found", "the task has changed")
        }
        lines[now] = begin + (done ? " " : "x") + end + rest
        return lines.joined(separator: "\n")
    }
}
