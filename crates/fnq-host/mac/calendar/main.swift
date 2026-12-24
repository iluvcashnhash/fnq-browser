// The calendars of the Mac for fnq. macOS asks about this app and not about the browser, because the system starts it.
// It has one guest: the fnq-host that called it, over a unix socket. It ends together with that one.
//
// Any program could start this app and use its permission. So it answers only the fnq-host in its own folder,
// and only while that one was itself started by a browser, and not from a command line or by an agent.
import AppKit
import EventKit

func connect(_ place: String) -> Int32? {
  let socket = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
  var address = sockaddr_un()
  address.sun_family = sa_family_t(AF_UNIX)
  let bytes = Array(place.utf8)
  guard socket >= 0, bytes.count < MemoryLayout.size(ofValue: address.sun_path) else { return nil }
  withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: bytes) }
  let size = socklen_t(MemoryLayout<sockaddr_un>.size)
  let done = withUnsafePointer(to: &address) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.connect(socket, $0, size) } }
  return done == 0 ? socket : nil
}

func trusted(_ socket: Int32) -> Bool {
  var pid = pid_t(0)
  var size = socklen_t(MemoryLayout<pid_t>.size)
  guard getsockopt(socket, SOL_LOCAL, LOCAL_PEERPID, &pid, &size) == 0, let guest = path(pid) else { return false }
  let ours = Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent("fnq-host").resolvingSymlinksInPath().path
  guard guest == ours, let above = parent(pid) else { return false }
  return isBrowser(above)
}

guard CommandLine.arguments.count == 2, let socket = connect(CommandLine.arguments[1]), trusted(socket) else { exit(1) }
signal(SIGPIPE, SIG_IGN)
let line = FileHandle(fileDescriptor: socket)
let calendars = Calendars()

func say(_ message: Fields) {
  guard var data = try? JSONSerialization.data(withJSONObject: message) else { return }
  if data.count > 900_000 { data = try! JSONSerialization.data(withJSONObject: ["id": message["id"] ?? 0, "error": ["code": "too_large", "message": "too many events"]]) }
  do { try line.write(contentsOf: data + Data([10])) } catch { exit(0) }
}

func handle(_ message: Fields) {
  guard let id = message["id"], let request = message["request"] as? Fields else { exit(1) }
  func reply() {
    do { say(["id": id, "ok": try calendars.answer(request)]) } catch let e as Problem {
      say(["id": id, "error": ["code": e.code, "message": e.text]])
    } catch {
      // The system's own words, which the owner needs: "the calendar is read-only", for example.
      say(["id": id, "error": ["code": "calendar_failed", "message": error.localizedDescription]])
    }
  }
  guard request["op"] as? String == "mac_open" else { return reply() }
  // Asks the owner the first time and answers at once later.
  let done: (Bool, Error?) -> Void = { _, _ in DispatchQueue.main.async { calendars.store.reset(); reply() } }
  if #available(macOS 14, *) { calendars.store.requestFullAccessToEvents(completion: done) } else { calendars.store.requestAccess(to: .event, completion: done) }
}

var told: DispatchWorkItem?
NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: calendars.store, queue: .main) { _ in
  // One change of a synchronized calendar comes as many.
  told?.cancel()
  told = DispatchWorkItem { say(["event": "calendar"]) }
  DispatchQueue.main.asyncAfter(deadline: .now() + 0.4, execute: told!)
}

Thread.detachNewThread {
  var waiting = Data()
  while let more = try? line.read(upToCount: 65_536), !more.isEmpty {
    waiting.append(more)
    while let end = waiting.firstIndex(of: 10) {
      let one = waiting[waiting.startIndex..<end]
      waiting = Data(waiting[waiting.index(after: end)...])
      guard let message = try? JSONSerialization.jsonObject(with: one) as? Fields else { exit(1) }
      DispatchQueue.main.async { handle(message) }
    }
  }
  exit(0) // the browser has closed
}

NSApplication.shared.setActivationPolicy(.accessory)
NSApplication.shared.run()
