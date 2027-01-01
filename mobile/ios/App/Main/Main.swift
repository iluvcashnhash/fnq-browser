import FnqApp
import FnqKit
import SwiftUI
import WebKit

@main struct Main: App {
    @State private var hub = Hub(Self.setup())
    var body: some Scene { WindowGroup { RootView(hub).task { await start() } } }

    private func start() async {
        #if DEBUG
        if Trial.on { await hub.start { try? await MadeUp.fill($0) }; return }
        #endif
        await hub.start()
    }
    private static func setup() -> Setup {
        #if DEBUG
        if Trial.on { return Trial.setup() }
        #endif
        // What sites keep stays out of the phone's backup like fnq's own data.
        for name in ["WebKit", "Cookies", "HTTPStorages"] {
            let dir = URL.libraryDirectory.appending(path: name)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try? Opening.keepOut(dir)
        }
        return Setup(maker: core, keys: Keychain(), root: .applicationSupportDirectory.appending(path: "fnq"), downloads: .documentsDirectory, door: { try Shelf.door(making: true) }, pages: pages, lists: lists)
    }
    static let core: CoreMaker = RealMaker()
    static var pages: URL? { Bundle.main.url(forResource: "board", withExtension: "html", subdirectory: "pages")?.deletingLastPathComponent() }
    static var lists: (texts: @Sendable () throws -> [String], version: String)? {
        guard let dir = Bundle.main.url(forResource: "lists", withExtension: nil), let version = try? String(contentsOf: dir.appending(path: "version.txt"), encoding: .utf8) else { return nil }
        return ({ try ["easylist.txt", "easyprivacy.txt"].map { try String(contentsOf: dir.appending(path: $0), encoding: .utf8) } }, version.trimmingCharacters(in: .whitespacesAndNewlines))
    }
}

#if DEBUG
/// For the tests in a simulator: made-up data in a new folder, and nothing of it stays. A released app does not have this.
@MainActor enum Trial {
    static let on = ProcessInfo.processInfo.arguments.contains("-fnq-trial")
    static func setup() -> Setup {
        let dir = URL.temporaryDirectory.appending(path: "trial-\(UUID().uuidString)")
        var setup = Setup(maker: Main.core, keys: Pocket(), root: dir.appending(path: "data"), downloads: dir.appending(path: "files"), pages: Main.pages, lists: Main.lists, store: .nonPersistent())
        // `-fnq-rest 2`: nobody waits five minutes in a test.
        let all = ProcessInfo.processInfo.arguments
        if let at = all.firstIndex(of: "-fnq-rest"), all.indices.contains(at + 1), let rest = Double(all[at + 1]) { setup.rest = rest }
        return setup
    }
    final class Pocket: Keys, @unchecked Sendable {
        private let lock = NSLock()
        private var keys: [String: Data] = [:]
        func read(_ name: String) throws -> Data? { lock.withLock { keys[name] } }
        func write(_ name: String, _ key: Data) throws { lock.withLock { keys[name] = key } }
        func remove(_ name: String) { lock.withLock { keys[name] = nil } }
    }
}
#endif
