import FnqKit
import Foundation
import Observation
import SwiftUI

/// The computer of this phone, and the exchange with it: what runs now, how the last one ended, and when the app does it by itself.
@MainActor @Observable final class Exchange {
    /// An exchange that runs.
    struct Run: Equatable {
        let id = UUID()
        /// `nil` while the phone gets paired: then only the code knows the name.
        let name: String?
        /// Nobody has asked for it, so it says nothing unless somebody looks.
        let quiet: Bool
        let began = Date.now
        var stopping = false
    }
    private(set) var computers: [Computer] = []
    private(set) var run: Run?
    private(set) var result: Exchanged?
    /// The code of what went wrong.
    private(set) var trouble: String?
    /// What the last undoing took back, until the next exchange.
    private(set) var undone: Exchanged?
    /// After an undoing the app waits for a word: an exchange by itself would bring back at once what was just taken back.
    private(set) var paused = false
    /// What the computer calls this phone. The phone's own name often is that of its owner, so the app does not even read it.
    var name = usual
    static let usual = "iPhone"

    @ObservationIgnored weak var hub: Hub?
    @ObservationIgnored private var tried: [String: Date] = [:]
    /// The system let the app run no longer.
    @ObservationIgnored private var timeIsUp = false
    /// Nobody saw the app for a while in the middle of an exchange.
    @ObservationIgnored private var wasAway = false
    /// Something of the system lay over the app in the middle of an exchange: perhaps its question about the local network.
    @ObservationIgnored private var inFront = true
    @ObservationIgnored private var wasCovered = false

    func begin(name: String?, paused: Bool) {
        (self.name, self.paused) = (name ?? Self.usual, paused)
        (result, trouble, undone, tried) = (nil, nil, nil, [:])
    }
    func load() async { if let fnq = hub?.fnq, let all = try? await fnq.computers(), hub?.fnq === fnq { computers = all } }

    /* ---------- exchanging ---------- */

    func pair(_ text: String) async {
        guard let code = PairingCode.read(text) else { (result, undone, trouble) = (nil, nil, "meet_bad_code"); return }
        // What runs by itself gives way to what the person wants.
        if run?.quiet == true { await end() }
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        await go(nil, quiet: false) { try await $0.pair(code, as: name.isEmpty ? Self.usual : name) }
    }
    func exchange(with computer: Computer) async {
        if run?.quiet == true { await end() }
        tried[computer.id] = .now
        await go(computer.name, quiet: false) { try await $0.exchange(with: computer.id) }
    }
    /// When the app is opened. If the computer is not there, nobody hears of it.
    func byItself() async {
        // Somebody who is reading a code wants something else.
        guard run == nil, !paused, hub?.sheet != .scan else { return }
        for computer in computers where Pace.isDue(after: [computer.last, tried[computer.id]].compactMap { $0 }.max(), rest: hub?.setup.rest ?? Pace.rest) {
            tried[computer.id] = .now
            await go(computer.name, quiet: true) { try await $0.exchange(with: computer.id) }
            if timeIsUp { tried[computer.id] = nil; return }
        }
    }

    private func go(_ name: String?, quiet: Bool, _ work: (Fnq) async throws -> Exchanged) async {
        guard run == nil, let hub, let fnq = hub.fnq else { return }
        let mine = Run(name: name, quiet: quiet)
        run = mine
        if !quiet { (result, trouble, undone) = (nil, nil, nil) }
        (timeIsUp, wasAway, wasCovered) = (false, false, false)
        let time = MoreTime { [weak self] in self?.timeIsUp = true; fnq.breakOff() }
        let done: Result<Exchanged, Error>
        do { done = .success(try await patiently(quiet) { try await work(fnq) }) } catch { done = .failure(error) }
        time.end()
        let stopped = run?.stopping ?? false
        run = nil
        // A backup has taken the place of the data meanwhile.
        guard hub.fnq === fnq else { return }
        // Also after an error: the computer may have heard the name of this phone before the connection broke.
        await load()
        switch done {
        case .success(let done):
            (trouble, undone) = (nil, nil)
            if !quiet || !done.isNothing { result = done }
            if !quiet { paused = false }
            hub.isPaired()
            await hub.readAnew()
            if !quiet { tell(hub.words("exchangeDone", done.name)) }
        case .failure(let error):
            let code = meaning((error as? Failure)?.code ?? "other", stopped: stopped)
            if quiet {
                // The computer is often simply not there. What needs somebody's hand waits on the screen of the computer.
                if !["meet_unreachable", "meet_broken", "meet_broken_off", "meet_asleep", "meet_busy"].contains(code) { trouble = code }
            } else {
                trouble = code
                tell(hub.place == .link ? hub.sentence(for: code) : hub.words("exchangeFailed"))
            }
        }
    }
    /// The system asks about the local network when the first connection is made, and lets none through until it has an answer.
    /// So a call that has failed behind a window of the system is made once more when that is gone.
    private func patiently(_ quiet: Bool, _ work: () async throws -> Exchanged) async throws -> Exchanged {
        do { return try await work() } catch let e as Failure where e.code == "meet_unreachable" && wasCovered && !quiet {
            while !inFront, !timeIsUp, run?.stopping == false { try? await Task.sleep(for: .milliseconds(100)) }
            guard !timeIsUp, run?.stopping == false else { throw e }
            return try await work()
        }
    }
    /// The system breaks connections of an app that nobody sees. That is no fault of the network or the data.
    private func meaning(_ code: String, stopped: Bool) -> String {
        if stopped { return code }
        if timeIsUp { return "meet_asleep" }
        return wasAway && ["meet_broken", "meet_broken_off", "meet_unreachable", "storage", "decrypt"].contains(code) ? "meet_asleep" : code
    }
    /// To somebody who looks at another screen, and to VoiceOver on every one.
    private func tell(_ text: String) {
        guard let hub else { return }
        if hub.place != .link { hub.say(text, hub.words("openIt")) { [weak hub] in hub?.go(.link) } } else { AccessibilityNotification.Announcement(text).post() }
    }
    func wentAway() { if run != nil { wasAway = true } }
    func isInFront(_ now: Bool) {
        inFront = now
        if !now, run != nil { wasCovered = true }
    }

    /// The core forgets a wish to stop that comes before the exchange has really begun, so it is told again until it ends.
    func breakOff() {
        guard let id = run?.id, run?.stopping == false else { return }
        run?.stopping = true
        Task {
            while run?.id == id {
                hub?.fnq?.breakOff()
                try? await Task.sleep(for: .milliseconds(200))
            }
        }
    }
    /// Breaks off and waits until nothing runs any more.
    func end() async {
        breakOff()
        while run != nil { try? await Task.sleep(for: .milliseconds(50)) }
    }

    /* ---------- undoing and forgetting ---------- */

    func undo() async {
        guard run == nil, let hub, let fnq = hub.fnq else { return }
        do {
            let done = try await fnq.undoExchange()
            (undone, result, trouble, paused) = (done, nil, nil, true)
            hub.keepNow()
            await hub.readAnew()
            tell(hub.words("undone"))
        } catch {
            let code = (error as? Failure)?.code ?? "other"
            hub.say(code == "not_found" ? hub.words("nothingToUndo") : hub.sentence(for: code))
        }
    }
    func forget(_ computer: Computer) async {
        guard run == nil, let hub, let fnq = hub.fnq else { return }
        do { try await fnq.forget(computer: computer.id) } catch { hub.failed(error) }
        await load()
        (result, trouble, undone) = (nil, nil, nil)
        if computers.isEmpty { paused = false }
        hub.keepNow()
    }
}

/// Asks the system to let the app go on for a while after the person has left it. That is about half a minute.
@MainActor final class MoreTime {
    #if os(iOS)
    private var task = UIBackgroundTaskIdentifier.invalid
    init(_ up: @escaping @MainActor () -> Void) {
        task = UIApplication.shared.beginBackgroundTask(withName: "exchange") { [weak self] in MainActor.assumeIsolated { up(); self?.end() } }
    }
    func end() {
        if task != .invalid { UIApplication.shared.endBackgroundTask(task) }
        task = .invalid
    }
    #else
    init(_ up: @escaping @MainActor () -> Void) {}
    func end() {}
    #endif
}
