// Translates a text with the languages of macOS, on this Mac. The text comes through standard input and is written
// nowhere. `prepare` lets macOS ask the person whether it may download the languages that are missing.
//
// Needs macOS 15. Older command line tools do not know Apple's interface for it; see build.rs.
import AppKit
import NaturalLanguage
import SwiftUI
import Translation
#if FNQ_INTERFACE
import _Translation_SwiftUI
#endif

struct Asked: Decodable {
  let text: String
  let to: String
  /// The target for a text that is in the language `to` already.
  let other: String
}
struct Answer: Encodable {
  let state: String
  var from: String?
  var to: String?
  var text: String?
}

func finish(_ answer: Answer) -> Never {
  let data = (try? JSONEncoder().encode(answer)) ?? Data()
  FileHandle.standardOutput.write(data)
  exit(0)
}

/// "zh-Hans" and "zh" are one language here, and so are "en-GB" and "en".
func same(_ a: String, _ b: String) -> Bool {
  Locale.Language(identifier: a).languageCode == Locale.Language(identifier: b).languageCode
}

func languages(_ asked: Asked) -> (from: String, to: String)? {
  let recognizer = NLLanguageRecognizer()
  recognizer.processString(asked.text)
  guard let from = recognizer.dominantLanguage?.rawValue, from != "und" else { return nil }
  return (from, same(from, asked.to) ? asked.other : asked.to)
}

@available(macOS 15.0, *)
@MainActor func work(_ asked: Asked, prepare: Bool) async {
  guard let (from, to) = languages(asked) else { finish(Answer(state: "unknown")) }
  let source = Locale.Language(identifier: from), target = Locale.Language(identifier: to)
  func status() async -> LanguageAvailability.Status { await LanguageAvailability().status(from: source, to: target) }
  switch await status() {
  case .unsupported: finish(Answer(state: "unsupported", from: from, to: to))
  case .supported where !prepare: finish(Answer(state: "missing", from: from, to: to))
  default: break
  }
  let run: (TranslationSession) async -> Void = { session in
    do {
      if prepare { try await session.prepareTranslation() }
      // The person may have said no, or the download goes on in the system's settings.
      guard case .installed = await status() else { finish(Answer(state: "missing", from: from, to: to)) }
      let answer = try await session.translate(asked.text)
      finish(Answer(state: "done", from: from, to: to, text: answer.targetText))
    } catch {
      FileHandle.standardError.write(Data("\(error)\n".utf8))
      finish(Answer(state: prepare ? "missing" : "failed", from: from, to: to))
    }
  }
  let window: NSWindow
  if prepare {
    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 460, height: 300), styleMask: [.titled], backing: .buffered, defer: false)
    window.title = "fnq"
  } else {
    // macOS gives a session only to something that is in a window. Nobody sees this one.
    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1, height: 1), styleMask: .borderless, backing: .buffered, defer: false)
    window.alphaValue = 0
    window.ignoresMouseEvents = true
  }
  window.isReleasedWhenClosed = false
  window.contentView = NSHostingView(rootView: Color.clear
    .frame(minWidth: 1, minHeight: 1)
    .translationTask(TranslationSession.Configuration(source: source, target: target), action: run))
  shown = window
  if prepare {
    window.center()
    window.makeKeyAndOrderFront(nil)
    NSApplication.shared.activate(ignoringOtherApps: true)
  } else {
    window.orderFrontRegardless()
  }
}
@MainActor var shown: NSWindow?

let prepare = CommandLine.arguments.dropFirst().first == "prepare"
guard let asked = try? JSONDecoder().decode(Asked.self, from: FileHandle.standardInput.readDataToEndOfFile()) else { exit(1) }
if #available(macOS 15.0, *) {
  let app = NSApplication.shared
  app.setActivationPolicy(prepare ? .accessory : .prohibited)
  Task { @MainActor in await work(asked, prepare: prepare) }
  app.run()
} else {
  finish(Answer(state: "old"))
}
