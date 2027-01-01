import AppKit
@testable import FnqApp
@testable import FnqKit
import Foundation
import Network
import WebKit

/// Pages on this Mac only, for the tests.
final class Server: @unchecked Sendable {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "server")
    private(set) var asked: [String] = []
    var pages: [String: (type: String, body: String)] = [:]
    var headers: [String: String] = [:]
    var port: UInt16 { listener.port!.rawValue }
    func url(_ path: String) -> URL { URL(string: "http://127.0.0.1:\(port)\(path)")! }

    init() async throws {
        let p = NWParameters.tcp
        p.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: p)
        listener.newConnectionHandler = { [weak self] c in self?.serve(c) }
        await withCheckedContinuation { done in
            listener.stateUpdateHandler = { [listener] in if case .ready = $0 { listener.stateUpdateHandler = nil; done.resume() } }
            listener.start(queue: queue)
        }
    }
    private func serve(_ c: NWConnection) {
        c.start(queue: queue)
        c.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [self] data, _, _, _ in
            let path = String(decoding: data ?? Data(), as: UTF8.self).split(separator: " ").dropFirst().first.map(String.init) ?? "/"
            asked.append(path)
            let page = pages[String(path.prefix { $0 != "?" })]
            let body = Data((page?.body ?? "missing").utf8)
            var head = "HTTP/1.1 \(page == nil ? "404 Not Found" : "200 OK")\r\nContent-Type: \(page?.type ?? "text/plain")\r\nContent-Length: \(body.count)\r\nConnection: close\r\n"
            if let more = headers[path] { head += more + "\r\n" }
            c.send(content: Data((head + "\r\n").utf8) + body, completion: .contentProcessed { _ in c.cancel() })
        }
    }
    func stop() { listener.cancel() }
}

/// The browser around a page, as a test needs it.
@MainActor final class Around: WebHost {
    var questions: [Question] = [], opened: [URL?] = [], sent: [String] = [], downloads: [WKDownload] = []
    var children: [SitePage] = []
    var shield: Shield?
    func pageChanged(_ page: SitePage) {}
    func pageVisited(_ page: SitePage) {}
    func pageAsks(_ page: SitePage, _ question: Question) { questions.append(question) }
    func pageOpens(_ page: SitePage, _ configuration: WKWebViewConfiguration, _ url: URL?) -> WKWebView? {
        opened.append(url)
        let child = SitePage(id: "child", isPrivate: page.isPrivate, configuration: configuration, shield: shield!)
        children.append(child)
        return child.view
    }
    func pageCloses(_ page: SitePage) {}
    func pageDownloads(_ page: SitePage, _ download: WKDownload) { downloads.append(download); download.cancel() }
    func pageSends(_ text: String, to action: SelectedAction, from page: SitePage) { sent.append(text) }
}

@MainActor func webChecks() async {
    NSApplication.shared.setActivationPolicy(.prohibited)
    func page(_ shield: Shield, _ around: Around, isPrivate: Bool = false) -> SitePage {
        around.shield = shield
        let page = SitePage(id: "t", isPrivate: isPrivate, configuration: SitePage.configuration(store: .nonPersistent()), shield: shield)
        page.host = around
        return page
    }
    func run(_ view: WKWebView, _ script: String) async throws -> String { try await view.callAsyncJavaScript(script, contentWorld: .page) as? String ?? "nothing" }

    await Checks.check("web: blocks, and counts only what was blocked") {
        try await inFolder { dir in
            let server = try await Server()
            defer { server.stop() }
            server.pages = [
                "/": ("text/html", """
                <title>Page</title><div class="ad">Buy</div><p>Text</p>
                <script src="/ads/one.js"></script><img src="/ads/two.png"><img src="/ads/two.png"><link rel="stylesheet" href="/ads/three.css">
                <img src="/missing.png"><script src="/missing.js"></script><img src="/ads/allowed.png"><iframe src="/frame"></iframe><iframe src="/ads/frame"></iframe>
                <script src="/last.js"></script>
                """),
                "/frame": ("text/html", "<img src='/ads/inner.png'>"),
                "/ads/frame": ("text/html", "blocked frame"),
                "/last.js": ("text/javascript", "document.title = 'Ready'"),
            ]
            let shield = Shield(), around = Around(), store = WKContentRuleListStore(url: dir)!
            let web = page(shield, around)
            // The page was made before the rules were ready, as at the first start.
            await shield.prepare({ ["127.0.0.1##.ad\n/ads/*\n/ads/frame$subdocument\n@@/ads/allowed.png"] }, version: "1", store: store)
            same(shield.phase, .on)
            web.load(server.url("/"))
            try await until("page") { web.title == "Ready" && !web.isLoading }
            try await until("count") { web.blocked >= 4 }
            try await Task.sleep(for: .milliseconds(300))
            same(web.blocked, 4) // one.js, two.png, three.css, inner.png
            same(server.asked.filter { $0.hasPrefix("/ads/") }, ["/ads/allowed.png"])
            yes(server.asked.contains("/missing.png"))
            same(try await run(web.view, "return getComputedStyle(document.querySelector('.ad')).display"), "none")
            // The rules are kept for the next start.
            let again = Shield()
            await again.prepare({ ["/ads/*"] }, version: "1", store: store)
            same(again.phase, .on)
            // Switched off for this site.
            shield.turn("127.0.0.1", off: true)
            web.load(server.url("/?again"))
            try await until("page") { web.view.url?.query() == "again" && web.title == "Ready" && !web.isLoading }
            yes(server.asked.contains("/ads/one.js"))
            same(web.blocked, 0)
            // Lists that cannot be read are no blocking, and it says so.
            let broken = Shield()
            await broken.prepare({ ["! nothing"] }, version: "2", store: store)
            same(broken.phase, .failed)
            web.end()
        }
    }
    await Checks.check("web: a page cannot make the count up") {
        try await inFolder { dir in
            let server = try await Server()
            defer { server.stop() }
            server.pages = ["/": ("text/html", """
            <title>-</title><img id=i><script>
            const image = document.getElementById("i");
            for (let n = 0; n < 5; n++) { const s = document.createElement("img"); s.dispatchEvent(new Event("error")); document.body.append(s); Object.defineProperty(s, "src", { value: "/ads/" + n }); s.dispatchEvent(new Event("error", { bubbles: true })); }
            document.title = [typeof webkit, typeof globalThis.webkit?.messageHandlers?.failed, typeof globalThis.webkit?.messageHandlers?.fnq, typeof fnqTransport].join();
            </script>
            """)]
            let shield = Shield(), around = Around()
            await shield.prepare({ ["/ads/*"] }, version: "1", store: WKContentRuleListStore(url: dir)!)
            let web = page(shield, around)
            web.load(server.url("/"))
            try await until("page") { web.title.contains("undefined") }
            try await Task.sleep(for: .milliseconds(300))
            same(web.blocked, 0)
            yes(web.title.hasSuffix("undefined,undefined,undefined"))
            web.end()
        }
    }
    await Checks.check("bridge: a site has none, and fnq's own pages do not open for it") {
        try await inFolder { dir in
            try Data("<title>Own</title>".utf8).write(to: dir.appending(path: "board.html"))
            let server = try await Server()
            defer { server.stop() }
            server.pages = ["/": ("text/html", "<title>Site</title><a href='fnq-page://app/board.html'>x</a><iframe id=f src='fnq-page://app/board.html'></iframe>")]
            let around = Around(), web = page(Shield(), around)
            web.load(server.url("/"))
            try await until("page") { web.title == "Site" && !web.isLoading }
            same(try await run(web.view, "return typeof globalThis.fnqTransport + typeof globalThis.webkit?.messageHandlers?.fnq"), "undefinedundefined")
            same(try await run(web.view, "try { await fetch('fnq-page://app/board.html'); return 'read' } catch { return 'refused' }"), "refused")
            _ = try await run(web.view, "document.querySelector('a').click(); return ''")
            try await Task.sleep(for: .milliseconds(300))
            _ = try? await run(web.view, "location.href = 'fnq-page://app/board.html'; return ''")
            try await Task.sleep(for: .milliseconds(300))
            same(web.view.url, server.url("/"))
            same(web.title, "Site")
            same(around.questions.count, 0)
            web.load(URL(string: "fnq-page://app/board.html")!)
            try await Task.sleep(for: .milliseconds(100))
            same(web.view.url, server.url("/"))
            web.end()
        }
    }
    await Checks.check("bridge: fnq's own page asks the core, a page inside it does not") {
        try await inFolder { dir in
            let server = try await Server()
            defer { server.stop() }
            server.pages = ["/": ("text/html", "<title>Foreign</title>")]
            try Data("<title>-</title><body></body><script src='own.js'></script>".utf8).write(to: dir.appending(path: "board.html"))
            try Data("""
            fnqTransport.onEvent((text) => { document.title = "event " + JSON.parse(text).event; });
            const answer = JSON.parse(await fnqTransport.send(JSON.stringify({ op: "folder_create", name: "From the page", parent: null })));
            document.title = answer.ok.name;
            """.utf8).write(to: dir.appending(path: "own.js"))
            try Data("secret".utf8).write(to: dir.deletingLastPathComponent().appending(path: "outside-\(dir.lastPathComponent).txt"))
            defer { try? FileManager.default.removeItem(at: dir.deletingLastPathComponent().appending(path: "outside-\(dir.lastPathComponent).txt")) }
            let fnq = Fnq(StandIn())
            var (opened, changed) = ([URL](), 0)
            let own = OwnPage(root: dir, fnq: fnq, gives: { if case .link(let url) = $0 { opened.append(url) } }, changed: { changed += 1 })
            own.load("board.html", ["folder": "a b&c"])
            // A classic script cannot wait at its top, so the page has it as a module.
            try Data("<title>-</title><body></body><script type='module' src='own.js'></script>".utf8).write(to: dir.appending(path: "board.html"))
            own.load("board.html", ["folder": "a b&c"])
            try await until("answer") { own.view.title == "From the page" }
            same(try await fnq.folders().map(\.name).last, "From the page")
            yes(changed > 0)
            same(try await run(own.view, "return new URLSearchParams(location.search).get('folder')"), "a b&c")
            own.tell(["event": "cards"])
            try await until("event") { own.view.title == "event cards" }

            // Links go to the browser, and only those of the web.
            let ask = { (text: String) in try await run(own.view, "return await fnqTransport.send(\(text))") }
            same(try await ask(#"'{"op":"phone_open","url":"https://a.example/"}'"#), #"{"ok":null}"#)
            yes(try await ask(#"'{"op":"phone_open","url":"file:///etc/passwd"}'"#).contains("only_computer"))
            yes(try await ask("'nonsense'").contains("invalid"))
            same(opened.map(\.absoluteString), ["https://a.example/"])

            // Neither the network nor a frame nor a place outside the folder.
            same(try await run(own.view, "try { await fetch('\(server.url("/"))'); return 'read' } catch { return 'refused' }"), "refused")
            for path in ["../outside-\(dir.lastPathComponent).txt", "%2e%2e/outside-\(dir.lastPathComponent).txt", "..%2foutside-\(dir.lastPathComponent).txt"] {
                same(try await run(own.view, "try { return await (await fetch('fnq-page://app/\(path)')).text() } catch { return 'refused' }"), "refused")
            }
            _ = try await run(own.view, "const f = document.createElement('iframe'); f.src = '\(server.url("/"))'; document.body.append(f); return ''")
            _ = try await run(own.view, "const f = document.createElement('iframe'); f.srcdoc = '<script>parent.document.title = typeof webkit?.messageHandlers?.fnq</script>'; document.body.append(f); return ''")
            _ = try? await run(own.view, "location.href = '\(server.url("/"))'; return ''")
            try await Task.sleep(for: .milliseconds(300))
            same(own.view.url?.scheme, "fnq-page")
            same(server.asked, [])

            // The door itself, whoever stands before it.
            yes(Bridge.mayAsk(scheme: "fnq-page", host: "app", main: true))
            for (scheme, host, main) in [("https", "app", true), ("fnq-page", "other", true), ("fnq-page", "app", false), ("", "", true), ("about", "", true)] { yes(!Bridge.mayAsk(scheme: scheme, host: host, main: main)) }
            own.end()
        }
    }
    await Checks.check("bridge: a site in the web view of an own page is refused") {
        // Even if a mistake elsewhere put the handler into a site's web view, it answers nothing.
        let server = try await Server()
        defer { server.stop() }
        server.pages = ["/": ("text/html", "<title>Site</title>")]
        var asked = 0
        let c = WKWebViewConfiguration()
        c.websiteDataStore = .nonPersistent()
        c.userContentController.addScriptMessageHandler(Bridge { _ in asked += 1; return "secret" }, contentWorld: .page, name: Bridge.name)
        let view = WKWebView(frame: .zero, configuration: c)
        view.load(URLRequest(url: server.url("/")))
        try await until("page") { view.title == "Site" && !view.isLoading }
        same(try await run(view, "try { return await webkit.messageHandlers.fnq.postMessage('{\"op\":\"folder_list\"}') } catch (e) { return String(e) }").contains("refused"), true)
        same(asked, 0)
    }
    await Checks.check("web: links to apps, downloads, new windows, selected text") {
        let server = try await Server()
        defer { server.stop() }
        server.pages = [
            "/": ("text/html", "<title>Site</title><a id=m href='mailto:a@b.example'>m</a><a id=f href='file:///etc/passwd'>f</a><a id=d href='/file.bin'>d</a><a id=n target=_blank href='/two'>n</a><p id=t>Deneb is far.</p><input type=password id=p value=hidden>"),
            "/two": ("text/html", "<title>Two</title><script>document.title += typeof opener</script>"),
            "/file.bin": ("application/octet-stream", "data"),
        ]
        let around = Around(), web = page(Shield(), around)
        web.load(server.url("/"))
        try await until("page") { web.title == "Site" && !web.isLoading }
        _ = try await run(web.view, "document.getElementById('m').click(); return ''")
        try await until("question") { around.questions.count == 1 }
        same(around.questions.first?.site, "127.0.0.1")
        _ = try await run(web.view, "document.getElementById('f').click(); return ''")
        _ = try await run(web.view, "document.getElementById('d').click(); return ''")
        try await until("download") { around.downloads.count == 1 }
        _ = try await run(web.view, "document.getElementById('n').click(); return ''")
        try await until("window") { around.children.first?.title.hasPrefix("Two") == true }
        same(around.questions.count, 1)
        _ = try await run(web.view, "getSelection().selectAllChildren(document.getElementById('t')); return ''")
        same(await web.selected(), "Deneb is far.")
        _ = try await run(web.view, "getSelection().removeAllRanges(); const p = document.getElementById('p'); p.focus(); p.select(); return ''")
        same(await web.selected(), "")
        server.stop()
        web.load(server.url("/gone"))
        try await until("problem") { web.problem != nil }
        same(web.problem, "failHost")
        web.end(); around.children.forEach { $0.end() }
    }
}
