// Checks the words for events on some that are never saved, so it needs no permission and touches no calendar.
import EventKit

@main struct Check {
  static func same(_ a: Any, _ b: Any, _ line: Int = #line) {
    let (a, b) = ("\(a)", "\(b)")
    if a != b { print("line \(line): \(a) is not \(b)"); exit(1) }
  }
  static func refused(_ fields: Fields, _ line: Int = #line) {
    do { try apply(fields, to: EKEvent(eventStore: store)); print("line \(line): was not refused"); exit(1) } catch {}
  }
  static let store = EKEventStore()
  static func event(_ fields: Fields) throws -> EKEvent {
    let event = EKEvent(eventStore: store)
    try apply(["title": "Exam", "all_day": false, "start": "2026-12-23T18:00", "end": "2026-12-23T19:30"].merging(fields) { $1 }, to: event)
    return event
  }
  static func times(_ e: EKEvent) -> [String] { [short(e)["start"] as! String, short(e)["end"] as! String] }
  static func every(_ e: EKEvent) -> [String] { let r = words(e) as? Fields; return ["\(r?["every"] ?? "-")", "\(r?["until"] ?? "-")"] }

  static func main() throws {
    let plain = try event([:])
    same(times(plain), ["2026-12-23T18:00", "2026-12-23T19:30"])
    same([words(plain), notice(plain)], [NSNull(), NSNull()])

    let days = try event(["all_day": true, "start": "2026-12-31", "end": "2027-01-02"])
    same(times(days), ["2026-12-31", "2027-01-02"])
    try apply(["all_day": false, "start": "2026-12-31T23:00", "end": "2027-01-01T00:00"], to: days)
    same(times(days), ["2026-12-31T23:00", "2027-01-01T00:00"])

    for name in ["day", "week", "month", "year"] {
      same(every(try event(["repeat": ["every": name, "until": NSNull()] as Fields])), [name, "<null>"])
      same(every(try event(["repeat": ["every": name, "until": "2027-02-28"]])), [name, "2027-02-28"])
    }
    let week = try event(["repeat": ["every": "week", "until": NSNull()] as Fields])
    try apply(["title": "Renamed"], to: week)
    same(every(week), ["week", "<null>"])
    week.recurrenceRules = [EKRecurrenceRule(recurrenceWith: .weekly, interval: 1, daysOfTheWeek: [EKRecurrenceDayOfWeek(.wednesday)], daysOfTheMonth: nil, monthsOfTheYear: nil, weeksOfTheYear: nil, daysOfTheYear: nil, setPositions: nil, end: nil)]
    same(every(week), ["week", "<null>"])
    week.recurrenceRules = [EKRecurrenceRule(recurrenceWith: .weekly, interval: 1, daysOfTheWeek: [EKRecurrenceDayOfWeek(.monday), EKRecurrenceDayOfWeek(.wednesday)], daysOfTheMonth: nil, monthsOfTheYear: nil, weeksOfTheYear: nil, daysOfTheYear: nil, setPositions: nil, end: nil)]
    same(every(week), ["other", "<null>"])
    week.recurrenceRules = [EKRecurrenceRule(recurrenceWith: .daily, interval: 2, end: nil)]
    same(every(week), ["other", "<null>"])
    week.recurrenceRules = [EKRecurrenceRule(recurrenceWith: .daily, interval: 1, end: EKRecurrenceEnd(occurrenceCount: 5))]
    same(every(week), ["other", "<null>"])
    try apply(["repeat": NSNull()], to: week)
    same(words(week), NSNull())

    // Moved to Thursday, a rule that names Wednesday goes along, but not for one of them alone.
    let thursday: Fields = ["all_day": false, "start": "2026-12-24T18:00", "end": "2026-12-24T19:30"]
    func lesson(_ days: [EKWeekday]) throws -> EKEvent {
      let e = try event([:])
      e.recurrenceRules = [EKRecurrenceRule(recurrenceWith: .weekly, interval: 1, daysOfTheWeek: days.map { EKRecurrenceDayOfWeek($0) }, daysOfTheMonth: nil, monthsOfTheYear: nil, weeksOfTheYear: nil, daysOfTheYear: nil, setPositions: nil, end: EKRecurrenceEnd(end: try date("2027-02-28T12:00")))]
      return e
    }
    let (all, one, later) = (try lesson([.wednesday]), try lesson([.wednesday]), try lesson([.monday, .wednesday]))
    try apply(thursday, to: all, following: true)
    same(every(all), ["week", "2027-02-28"])
    same(pinned(all.recurrenceRules![0]), false)
    try apply(thursday, to: one)
    same(one.recurrenceRules![0].daysOfTheWeek![0].dayOfTheWeek.rawValue, EKWeekday.wednesday.rawValue)
    do { try apply(thursday, to: later, following: true); print("a rule of its own was moved"); exit(1) } catch let e as Problem { same(e.code, "calendar_rule") }
    try apply(["all_day": false, "start": "2026-12-23T19:00", "end": "2026-12-23T20:00"], to: try lesson([.monday, .wednesday]), following: true)

    // What fnq cannot show whole is named, and any change is another stamp.
    let long = try event(["place": "Apple Park\nCupertino"])
    let seen = whole(long)["stamp"] as! String
    same([whole(long)["cut"]!, whole(long)["place"]!, whole(long)["stamp"]!], [[String](), "Apple Park\nCupertino", seen] as [Any])
    long.notes = String(repeating: "a", count: 20_001)
    same(whole(long)["cut"]!, ["note"])
    same(seen == whole(long)["stamp"] as! String, false)

    same([isBrowser(getpid()), isBrowser(getppid()), isBrowser(1)], [false, false, false])

    let bell = try event(["remind": 15])
    same(notice(bell), 15)
    bell.addAlarm(EKAlarm(relativeOffset: 0))
    same(notice(bell), "other")
    let morning = try event(["all_day": true, "start": "2026-12-24", "end": "2026-12-24", "remind": 0])
    same([notice(morning), morning.alarms!.first!.relativeOffset], [0 as Int, 32400.0] as [Any])
    try apply(["remind": NSNull()], to: bell)
    same(notice(bell), NSNull())

    let (early, late) = (try event(["title": "Early"]), try event(["title": "Late", "start": "2026-12-25T10:00", "end": "2026-12-25T11:00"]))
    same(try ["2026-12-20", "2026-12-23T19:00", "2026-12-24", "2026-12-30"].map { nearest([late, early], try date($0))!.title! }, ["Early", "Early", "Late", "Late"])

    refused(["title": "  "])
    refused(["title": "A", "surprise": 1])
    refused(["start": "2026-12-23T18:00"])
    refused(["all_day": false, "start": "2026-02-30T10:00", "end": "2026-03-03T10:00"])
    refused(["all_day": false, "start": "2026-12-23T18:00", "end": "2026-12-23T17:00"])
    refused(["all_day": true, "start": "2026-12-23T18:00", "end": "2026-12-23T19:00"])
    refused(["all_day": true, "start": "2026-12-23", "end": "2026-12-23", "repeat": ["every": "other"]])
    refused(["all_day": true, "start": "2026-12-23", "end": "2026-12-23", "repeat": ["every": "day", "until": "2026-12-22"]])
    print("ok")
  }
}
