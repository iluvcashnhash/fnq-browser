// Events of the Mac in the words of fnq. Times are what the clock on the wall shows: "2026-12-23T18:00",
// and "2026-12-23" for whole days, of which the last one is named too.
import AppKit
import CryptoKit
import EventKit

typealias Fields = [String: Any]

struct Problem: Error {
  let code: String
  let text: String
  init(_ code: String, _ text: String) { self.code = code; self.text = text }
}

let mostEvents = 2_000

/// The calendar of the clock on the wall, in the zone where the Mac is now.
func wall() -> Calendar {
  var calendar = Calendar(identifier: .gregorian)
  calendar.timeZone = .current
  return calendar
}

func text(_ date: Date, day: Bool) -> String {
  let p = wall().dateComponents([.year, .month, .day, .hour, .minute], from: date)
  let start = String(format: "%04d-%02d-%02d", p.year!, p.month!, p.day!)
  return day ? start : start + String(format: "T%02d:%02d", p.hour!, p.minute!)
}

/// A time that the clocks skip in spring becomes the next one that exists.
func date(_ text: String) throws -> Date {
  let bad = Problem("invalid", "not a time")
  let parts = text.split(whereSeparator: { "-T:".contains($0) }).map { Int($0) }
  guard parts.count == 3 || parts.count == 5, !parts.contains(nil) else { throw bad }
  let n = parts.map { $0! }
  var p = DateComponents(year: n[0], month: n[1], day: n[2])
  if n.count == 5 { (p.hour, p.minute) = (n[3], n[4]) }
  guard (1900...2999).contains(n[0]), (1...12).contains(n[1]), (1...31).contains(n[2]),
    n.count == 3 || ((0...23).contains(n[3]) && (0...59).contains(n[4])), let out = wall().date(from: p),
    wall().component(.day, from: out) == n[2]
  else { throw bad }
  return out
}

/* ---------- rules and reminders ---------- */

let rules: [(String, EKRecurrenceFrequency)] = [("day", .daily), ("week", .weekly), ("month", .monthly), ("year", .yearly)]

/// `other` is a rule that fnq can neither show nor change, such as "every second Tuesday".
func words(_ event: EKEvent) -> Any {
  guard let all = event.recurrenceRules, let rule = all.first else { return NSNull() }
  let other: Fields = ["every": "other", "until": NSNull()]
  let p = wall().dateComponents([.year, .month, .day, .weekday], from: event.startDate)
  // Calendars often name the day although it follows from the start.
  let weekday = rule.daysOfTheWeek.map { $0.count == 1 && $0[0].weekNumber == 0 && $0[0].dayOfTheWeek.rawValue == p.weekday && rule.frequency == .weekly } ?? true
  let day = rule.daysOfTheMonth.map { $0 == [NSNumber(value: p.day!)] } ?? true
  let month = rule.monthsOfTheYear.map { $0 == [NSNumber(value: p.month!)] } ?? true
  let count = rule.recurrenceEnd?.occurrenceCount ?? 0
  guard all.count == 1, rule.interval == 1, weekday, day, month, count == 0, rule.weeksOfTheYear == nil, rule.daysOfTheYear == nil, rule.setPositions == nil,
    let every = rules.first(where: { $0.1 == rule.frequency })?.0
  else { return other }
  return ["every": every, "until": rule.recurrenceEnd?.endDate.map { text($0, day: true) } ?? NSNull()] as Fields
}

func rule(_ value: Any, start: Date) throws -> EKRecurrenceRule? {
  if value is NSNull { return nil }
  guard let value = value as? Fields, let every = value["every"] as? String, let kind = rules.first(where: { $0.0 == every })?.1 else {
    throw Problem("invalid", "not a repeat")
  }
  var end: EKRecurrenceEnd?
  if let until = value["until"] as? String {
    // The whole last day counts.
    let last = wall().date(byAdding: DateComponents(day: 1, second: -1), to: try date(until))!
    guard last >= start else { throw Problem("invalid", "the repeat ends before it begins") }
    end = EKRecurrenceEnd(end: last)
  }
  return EKRecurrenceRule(recurrenceWith: kind, interval: 1, end: end)
}

/// Nobody wants to hear of a whole day at midnight, so its reminders count from nine in the morning.
func bell(_ event: EKEvent) -> Double { event.isAllDay ? 9 * 60 : 0 }

/// Minutes before the start. `other` stands for several reminders, places and fixed times.
func notice(_ event: EKEvent) -> Any {
  guard let alarms = event.alarms, let first = alarms.first else { return NSNull() }
  let minutes = bell(event) - first.relativeOffset / 60
  guard alarms.count == 1, first.absoluteDate == nil, first.structuredLocation == nil, minutes >= 0, minutes == minutes.rounded() else { return "other" }
  return Int(minutes)
}

/* ---------- one event ---------- */

func place(_ event: EKEvent) -> Double { (event.occurrenceDate ?? event.startDate).timeIntervalSince1970 * 1000 }

func short(_ event: EKEvent) -> Fields {
  let mine = event.organizer.map(\.isCurrentUser) ?? true
  return [
    "id": event.eventIdentifier ?? "", "at": place(event), "calendar": event.calendar?.calendarIdentifier ?? "",
    "title": String((event.title ?? "").prefix(300)), "all_day": event.isAllDay,
    "start": text(event.startDate, day: event.isAllDay), "end": text(max(event.endDate, event.startDate), day: event.isAllDay),
    "place": String((event.location ?? "").prefix(1000)), "repeats": event.hasRecurrenceRules || event.isDetached,
    "can_edit": mine && event.calendar?.allowsContentModifications == true,
  ]
}

/// `cut` names what is too long to be shown whole, and so must not be written back.
func whole(_ event: EKEvent) -> Fields {
  let long = [("title", event.title, 300), ("place", event.location, 1000), ("note", event.notes, 20_000)]
  var all = short(event).merging([
    "note": String((event.notes ?? "").prefix(20_000)), "repeat": words(event), "remind": notice(event), "guests": event.hasAttendees,
    "cut": long.filter { ($0.1 ?? "").count > $0.2 }.map(\.0),
  ]) { $1 }
  // Not every account tells when an event was changed, so what is shown counts too.
  let seen = (try? JSONSerialization.data(withJSONObject: all, options: .sortedKeys)) ?? Data()
  let changed = (event.lastModifiedDate ?? event.creationDate)?.timeIntervalSince1970 ?? 0
  all["stamp"] = "\(changed) " + SHA256.hash(data: seen).prefix(16).map { String(format: "%02x", $0) }.joined()
  return all
}

/// The one that is on now or comes next, or else the one that was last.
func nearest(_ all: [EKEvent], _ now: Date) -> EKEvent? {
  all.filter { $0.endDate >= now }.min { $0.startDate < $1.startDate } ?? all.max { $0.startDate < $1.startDate }
}

/// Whether a rule names days itself instead of taking them from the start.
func pinned(_ rule: EKRecurrenceRule) -> Bool {
  let days: [[Any]?] = [rule.daysOfTheWeek, rule.daysOfTheMonth, rule.daysOfTheYear, rule.weeksOfTheYear, rule.monthsOfTheYear, rule.setPositions]
  return days.contains { !($0 ?? []).isEmpty }
}

/// Only what is named changes. Everything else of the event stays as the calendar has it.
/// `following` tells that a repeat is meant from here on, and not this one alone.
func apply(_ fields: Fields, to event: EKEvent, following: Bool = false) throws {
  let known: Set = ["title", "all_day", "start", "end", "place", "note", "repeat", "remind"]
  guard known.isSuperset(of: fields.keys) else { throw Problem("invalid", "unknown field") }
  if let title = fields["title"] {
    guard let title = title as? String, !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, title.count <= 300 else { throw Problem("invalid", "the event has no name") }
    event.title = title
  }
  if let place = fields["place"] as? String { event.location = place.isEmpty ? nil : String(place.prefix(1000)) }
  if let note = fields["note"] as? String { event.notes = note.isEmpty ? nil : String(note.prefix(20_000)) }
  if fields["start"] != nil || fields["end"] != nil || fields["all_day"] != nil {
    guard let from = fields["start"] as? String, let to = fields["end"] as? String, let days = fields["all_day"] as? Bool, from.count == (days ? 10 : 16), to.count == from.count else {
      throw Problem("invalid", "a time comes as a whole")
    }
    let (start, end) = (try date(from), try date(to))
    let repeats = following && fields["repeat"] == nil && (event.recurrenceRules ?? []).contains(where: pinned)
    let old = repeats && text(event.startDate, day: true) != text(start, day: true) ? words(event) : nil
    guard end >= start else { throw Problem("invalid", "the end is before the start") }
    event.isAllDay = days
    event.startDate = start
    event.endDate = days ? wall().date(byAdding: DateComponents(day: 1, second: -1), to: end)! : end
    // One without a zone would move along with the Mac. One with a zone keeps it.
    if !days, event.timeZone == nil { event.timeZone = .current }
    // The rule would go on naming the old day.
    if let old {
      guard (old as? Fields)?["every"] as? String != "other" else { throw Problem("calendar_rule", "a rule of its own cannot move to another day") }
      event.recurrenceRules = try rule(old, start: start).map { [$0] }
    }
  }
  if let value = fields["repeat"] { event.recurrenceRules = try rule(value, start: event.startDate).map { [$0] } }
  if let value = fields["remind"] {
    if value is NSNull { event.alarms = nil } else {
      guard let minutes = value as? Int, (0...40_320).contains(minutes) else { throw Problem("invalid", "not a reminder") }
      event.alarms = [EKAlarm(relativeOffset: (bell(event) - Double(minutes)) * 60)]
    }
  }
}

/* ---------- requests ---------- */

final class Calendars {
  let store = EKEventStore()

  func calendars() -> Fields {
    let all = store.calendars(for: .event).map { c -> Fields in
      let color = NSColor(cgColor: c.cgColor ?? .black)?.usingColorSpace(.sRGB) ?? .gray
      let parts = [color.redComponent, color.greenComponent, color.blueComponent].map { Int((min(max($0, 0), 1) * 255).rounded()) }
      return [
        "id": c.calendarIdentifier, "title": c.title, "account": c.source?.title ?? "", "writable": c.allowsContentModifications,
        "color": String(format: "#%02x%02x%02x", parts[0], parts[1], parts[2]),
      ]
    }
    return ["calendars": all, "preferred": store.defaultCalendarForNewEvents?.calendarIdentifier ?? NSNull()]
  }

  func events(_ request: Fields) throws -> Fields {
    guard let from = request["from"] as? String, let to = request["to"] as? String, let hidden = request["hidden"] as? [String] else { throw Problem("invalid", "no days") }
    let (start, last) = (try date(from), try date(to))
    let end = wall().date(byAdding: .day, value: 1, to: last)!
    guard end > start, end.timeIntervalSince(start) < 400 * 86_400 else { throw Problem("invalid", "too many days") }
    let shown = store.calendars(for: .event).filter { !hidden.contains($0.calendarIdentifier) }
    // Without this macOS would take an empty list for all calendars.
    guard !shown.isEmpty else { return ["events": [Fields](), "more": false] }
    let found = store.events(matching: store.predicateForEvents(withStart: start, end: end, calendars: shown))
    return ["events": found.prefix(mostEvents).map(short), "more": found.count > mostEvents]
  }

  func find(_ request: Fields) throws -> EKEvent {
    guard let id = request["id"] as? String, let at = request["at"] as? Double else { throw Problem("invalid", "no event") }
    guard let first = store.event(withIdentifier: id) else { throw Problem("not_found", "the event is gone") }
    if abs(place(first) - at) < 1000 { return first }
    // Looked for among its neighbours, because one of a repeat may have been moved to another day.
    let when = Date(timeIntervalSince1970: at / 1000)
    for days in [2.0, 60.0] {
      let near = store.predicateForEvents(withStart: when.addingTimeInterval(-days * 86_400), end: when.addingTimeInterval(days * 86_400), calendars: first.calendar.map { [$0] })
      if let event = store.events(matching: near).first(where: { $0.eventIdentifier == id && abs(place($0) - at) < 1000 }) { return event }
    }
    throw Problem("not_found", "the event is gone")
  }

  /// Events by their ids alone, wherever they have been moved to. Of a repeat it is the nearest one.
  func linked(_ request: Fields) throws -> Fields {
    guard let ids = request["ids"] as? [String], ids.count <= 200, let hidden = request["hidden"] as? [String] else { throw Problem("invalid", "no events") }
    let now = Date()
    var read: [String: [String: [EKEvent]]] = [:] // one search serves all repeats of a calendar
    func around(_ calendar: EKCalendar, _ days: Double) -> [String: [EKEvent]] {
      let key = "\(calendar.calendarIdentifier) \(days)"
      if let known = read[key] { return known }
      let other = now.addingTimeInterval(days * 86_400)
      let found = store.events(matching: store.predicateForEvents(withStart: min(now, other), end: max(now, other), calendars: [calendar]))
      let sorted = Dictionary(grouping: found) { $0.eventIdentifier ?? "" }
      read[key] = sorted
      return sorted
    }
    return ["events": ids.map { id -> Fields in
      guard let first = store.event(withIdentifier: id), let calendar = first.calendar else { return ["id": id, "state": "missing"] }
      if hidden.contains(calendar.calendarIdentifier) { return ["id": id, "state": "hidden"] }
      var event = first
      if first.hasRecurrenceRules {
        // macOS looks at most four years far, which is enough for 29 February.
        for days in [370.0, 1460, -370, -1460] { if let near = nearest(around(calendar, days)[id] ?? [], now) { event = near; break } }
      }
      return short(event).merging(["id": id, "state": "found"]) { $1 }
    }]
  }

  /// The event, if it is still the one that the person has seen.
  func same(_ request: Fields) throws -> EKEvent {
    let event = try find(request)
    guard let seen = request["stamp"] as? String, seen == whole(event)["stamp"] as? String else { throw Problem("conflict", "the event was changed elsewhere") }
    guard short(event)["can_edit"] as? Bool == true else { throw Problem("calendar_locked", "the event cannot be changed") }
    return event
  }

  func save(_ request: Fields) throws -> Fields {
    guard let fields = request["fields"] as? Fields else { throw Problem("invalid", "no fields") }
    let event: EKEvent
    if request["id"] is String {
      event = try same(request)
    } else {
      guard let id = request["calendar"] as? String, let calendar = store.calendar(withIdentifier: id) else { throw Problem("not_found", "the calendar is gone") }
      guard calendar.allowsContentModifications else { throw Problem("calendar_locked", "the calendar cannot be changed") }
      event = EKEvent(eventStore: store)
      event.calendar = calendar
    }
    let following = request["following"] as? Bool == true
    do {
      try apply(fields, to: event, following: following)
      try store.save(event, span: following ? .futureEvents : .thisEvent, commit: true)
    } catch {
      store.reset() // or the half that did not work would come along with the next change
      throw error
    }
    return ["id": event.eventIdentifier ?? "", "at": place(event)]
  }

  func remove(_ request: Fields) throws -> Fields {
    do {
      try store.remove(try same(request), span: request["following"] as? Bool == true ? .futureEvents : .thisEvent, commit: true)
    } catch {
      store.reset()
      throw error
    }
    return [:]
  }

  func answer(_ request: Fields) throws -> Fields {
    NSTimeZone.resetSystemTimeZone()
    let op = request["op"] as? String
    let status = EKEventStore.authorizationStatus(for: .event)
    var allowed = status == .authorized
    if #available(macOS 14, *) { allowed = status == .fullAccess }
    if op == "mac_open" { return ["state": allowed ? "granted" : "denied"] }
    guard allowed else { throw Problem("calendar_denied", "macOS does not allow it") }
    switch op {
    case "mac_calendars": return calendars()
    case "mac_events": return try events(request)
    case "mac_linked": return try linked(request)
    case "mac_event": return whole(try find(request))
    case "mac_save": return try save(request)
    case "mac_remove": return try remove(request)
    default: throw Problem("invalid", "unknown request")
    }
  }
}
