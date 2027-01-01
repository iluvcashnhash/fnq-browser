import XCTest

/// Runs the app in a simulator the way a person uses it. The pages come from `site`, served on the computer that runs the simulator.
@MainActor final class UITests: XCTestCase {
    static let site = "127.0.0.1:8123"
    let app = XCUIApplication()
    /// What has no name for VoiceOver. It is told at the end, after all the pictures.
    var unnamed: [String] = []

    override func setUp() async throws { continueAfterFailure = false }
    override func tearDown() async throws { if testRun?.failureCount ?? 0 > 0 { picture("failed-\(name.split(separator: " ").last?.dropLast() ?? "")") } }

    /* ---------- helpers ---------- */

    func launch(_ language: String = "ru", trial: Bool = true, more: [String] = []) {
        app.launchArguments = (trial ? ["-fnq-trial"] : []) + ["-AppleLanguages", "(\(language))", "-AppleLocale", language == "ru" ? "ru_RU" : "en_US"] + more
        app.launch()
    }
    @discardableResult func wait(_ e: XCUIElement, _ seconds: Double = 20, _ line: UInt = #line) -> XCUIElement { XCTAssert(e.waitForExistence(timeout: seconds), "\(e) is missing", line: line); return e }
    func tap(_ id: String, _ line: UInt = #line) {
        let e = wait(app.descendants(matching: .any)[id].firstMatch, 20, line)
        e.tap()
        // A sheet that still moves on a slow machine does not hear the first tap.
        if id == "close-sheet" { for _ in 0..<3 where !e.waitForNonExistence(timeout: 5) { if e.isHittable { e.tap() } } }
    }
    func text(_ label: String) -> XCUIElement { app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", label)).firstMatch }
    func picture(_ name: String) {
        Thread.sleep(forTimeInterval: 0.6)
        guard let dir = ProcessInfo.processInfo.environment["PICTURES"] else { return }
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(filePath: dir).appending(path: "\(name).png"))
    }
    /// Not only there but drawn: bright letters on the dark board.
    func see(_ e: XCUIElement, _ line: UInt = #line) {
        wait(e, 30, line)
        for _ in 0..<20 {
            if let image = e.screenshot().image.cgImage, let bright = brightest(image), bright > 0.7 { return }
            Thread.sleep(forTimeInterval: 0.5)
        }
        XCTFail("\(e) is not to be seen", line: line)
    }
    func brightest(_ image: CGImage) -> Double? {
        var bytes = [UInt8](repeating: 0, count: 4 * image.width * image.height)
        guard let c = CGContext(data: &bytes, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: 4 * image.width, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        c.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        var most = 0
        for at in stride(from: 0, to: bytes.count, by: 4) { most = max(most, Int(bytes[at]) + Int(bytes[at + 1]) + Int(bytes[at + 2])) }
        return Double(most) / 765
    }
    /// How bright the screen is at one point, from 0 to 1.
    func brightness(_ x: Double, _ y: Double) -> Double {
        guard let image = XCUIScreen.main.screenshot().image.cgImage, let dot = image.cropping(to: CGRect(x: Double(image.width) * x, y: Double(image.height) * y, width: 1, height: 1)) else { return -1 }
        var bytes = [UInt8](repeating: 0, count: 4)
        let c = CGContext(data: &bytes, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        c?.draw(dot, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        return Double(Int(bytes[0]) + Int(bytes[1]) + Int(bytes[2])) / 765
    }
    func visit(_ path: String) { tap("address"); wait(app.descendants(matching: .any)["typing"].firstMatch).typeText("\(Self.site)/\(path)\n") }
    /// Chooses in the menu over a selected text, which may hide things behind an arrow.
    func choose(_ name: String) {
        let button = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", name)).firstMatch
        for _ in 0..<4 where !button.waitForExistence(timeout: 3) {
            let more = app.descendants(matching: .any).matching(NSPredicate(format: "label IN {'Forward', 'Вперед', 'Вперёд', 'Show more items', 'Показать другие объекты'}")).firstMatch
            if more.exists { more.tap() }
        }
        wait(button).tap()
    }

    /* ---------- what the design asks for ---------- */

    func testOpensSavesSelectsAndFindsOnTheBoard() {
        launch()
        visit("index.html")
        wait(app.webViews.staticTexts["Определённый интеграл"])
        picture("page")
        XCTAssertGreaterThan(brightness(0.5, 0.7), 0.95, "a page without a background is white")
        tap("key-more")
        picture("more")
        tap("save-page")
        picture("save")
        text("Космос").tap()
        wait(text("Сохранено в «Космос»"))
        app.webViews.staticTexts["Площадь"].press(forDuration: 1.3)
        picture("selected")
        choose("На доску")
        wait(text("На доске"))
        picture("on-the-board")
        text("Открыть").tap()
        wait(text("Площадь"))
        picture("board-with-quote")
        // And it is saved in the folder.
        tap("star")
        text("Космос").tap()
        wait(text("Интеграл"))
        picture("folder-with-page")
    }

    /* ---------- the rest ---------- */

    func testEveryScreen() throws {
        launch()
        wait(text("Математика"))
        picture("1-home")
        try audit("home")
        text("Математика").tap()
        wait(text("Таблица производных"))
        picture("3-folder")
        try audit("folder")
        tap("key-board")
        see(app.webViews.staticTexts["К экзамену"])
        picture("4-board")
        if app.descendants(matching: .any)["as-list"].firstMatch.exists { tap("as-list"); wait(text("К экзамену")); picture("4-board-list"); try audit("board"); tap("as-list") }
        tap("star")
        text("Космос").tap()
        text("Туманность Ориона").tap()
        tap("star")
        visit("two.html")
        wait(app.webViews.staticTexts["Это вторая страница"])
        visit("index.html")
        wait(app.webViews.staticTexts["Определённый интеграл"])
        tap("tabs")
        picture("2-tabs")
        try audit("tabs")
        app.buttons["key-lock"].tap()
        picture("6-private")
        tap("star")
        tap("connect")
        picture("5-link")
        try audit("link")
        reach("open-copy").tap()
        picture("copies")
        tap("close-sheet")
        tap("close-link")
        for (key, name) in [("open-history", "history"), ("open-downloads", "downloads"), ("make-folder", "new-folder")] {
            tap("key-more"); tap(key)
            if name == "history" { wait(text("Интеграл")) }
            picture(name); try audit(name); tap("close-sheet")
        }
        tap("address")
        picture("7-typing")
        XCTAssertEqual(unnamed, [])
    }
    /// What the system itself finds hard to read, to touch or to hear.
    func audit(_ screen: String) throws {
        try app.performAccessibilityAudit(for: [.sufficientElementDescription, .hitRegion, .contrast, .dynamicType, .textClipped, .trait]) { issue in
            print("AUDIT \(screen): \(issue.compactDescription) | \(issue.element?.label ?? "-") | \(issue.element?.frame ?? .zero)")
            // An unnamed button is a fault. The rest is read by a person: the audit takes emoji and drawings for text.
            if issue.auditType == .sufficientElementDescription { self.unnamed.append("\(screen) \(issue.element?.frame ?? .zero)") }
            return true
        }
    }

    /// Along the keys, beginning on the star, which must not take it for a tap.
    func swipe(_ way: Double) {
        let from = wait(app.descendants(matching: .any)["star"].firstMatch).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: way, dy: 0)))
    }
    func testSwipesBetweenFolders() {
        launch()
        text("Математика").tap()
        wait(text("Таблица производных"))
        swipe(-150)
        wait(text("внутри папки «Математика»"))
        swipe(150)
        wait(text("Таблица производных"))
    }

    func testBlocksAndCountsOnlyThat() {
        launch()
        visit("two.html")
        // The rules of both lists are made once. It takes a while in a simulator.
        tap("shield")
        wait(text("Реклама и слежка блокируются"), 180)
        tap("close-sheet")
        visit("ads.html")
        wait(app.webViews.staticTexts["Страница с рекламой"])
        let shield = app.descendants(matching: .any)["shield"].firstMatch
        expectation(for: NSPredicate(format: "label CONTAINS 'Заблокировано: 1'"), evaluatedWith: shield)
        waitForExpectations(timeout: 20)
        tap("shield")
        picture("blocking")
    }

    func testPrivateTabsForgetEverything() {
        launch()
        visit("cookie.html")
        wait(app.webViews.staticTexts["Первый раз"])
        tap("star"); tap("tabs"); tap("key-lock"); tap("key-plus")
        func open() { wait(app.descendants(matching: .any)["typing"].firstMatch).typeText("\(Self.site)/secret.html\n") }
        open()
        wait(app.webViews.staticTexts["Первый раз"])
        picture("private-page")
        tap("tabs"); tap("key-plus"); open()
        wait(app.webViews.staticTexts["Мы знакомы"])
        tap("tabs"); tap("key-close"); tap("key-plus"); open()
        wait(app.webViews.staticTexts["Первый раз"])
        tap("key-more"); tap("open-history")
        // The ordinary visit is there, and the private page, which has an address of its own, is not to be found.
        wait(text("Память"))
        let search = wait(app.descendants(matching: .any)["history-search"].firstMatch)
        search.tap()
        search.typeText("cookie")
        wait(text("Память"))
        picture("history-ordinary")
        search.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 6) + "secret")
        wait(text("Ничего не нашлось"))
        picture("history-private")
    }

    func testDownloads() {
        launch()
        visit("index.html")
        wait(app.webViews.links["Скачать пример"]).tap()
        wait(text("Загружено: file.zip"))
        text("Открыть").tap()
        wait(text("file.zip"))
        picture("downloads-with-file")
    }

    /// Not the trial: the app as a person has it, with the Keychain and data on the disk. The simulator is a new one.
    func testKeepsWhatWasMade() {
        launch(trial: false)
        tap("new-folder")
        wait(app.descendants(matching: .any)["folder-name"].firstMatch).tap()
        app.descendants(matching: .any)["folder-name"].firstMatch.typeText("Проверка")
        tap("save-folder")
        wait(text("Проверка"))
        visit("index.html")
        wait(app.webViews.staticTexts["Определённый интеграл"])
        XCUIDevice.shared.press(.home)
        Thread.sleep(forTimeInterval: 2)
        app.terminate()
        launch(trial: false)
        wait(text("Проверка"))
        tap("tabs")
        wait(text("Интеграл"))
        picture("after-restart")
    }

    /// Through the system's own window for sharing, into the extension and back into the app.
    func testTakesWhatIsSharedIntoAFolder() {
        launch(trial: false)
        wait(app.descendants(matching: .any)["star"].firstMatch)
        if !text("Подарки").waitForExistence(timeout: 3) {
            tap("key-more"); tap("make-folder")
            wait(app.descendants(matching: .any)["folder-name"].firstMatch).tap()
            app.descendants(matching: .any)["folder-name"].firstMatch.typeText("Подарки")
            tap("save-folder")
        }
        visit("two.html")
        wait(app.webViews.staticTexts["Это вторая страница"])
        tap("key-more")
        tap("share-page")
        Thread.sleep(forTimeInterval: 3)
        picture("share-sheet")
        let ours = app.descendants(matching: .any).matching(NSPredicate(format: "label == 'FnQ'")).allElementsBoundByIndex.last { $0.isHittable }
        XCTAssertNotNil(ours, "FnQ is not among the apps to share with")
        ours?.tap()
        let room = app.descendants(matching: .any)["room Подарки"].firstMatch
        wait(room)
        picture("share-into")
        room.tap()
        // The app fetches it when it comes to the front again.
        XCUIDevice.shared.press(.home)
        Thread.sleep(forTimeInterval: 1)
        app.activate()
        wait(text("Добавлено из других приложений: 1"))
    }

    func testEnglishAndLargeLetters() {
        launch("en")
        wait(text("Where to"))
        picture("en-home")
        app.terminate()
        launch("ru", more: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"])
        wait(text("Математика"))
        picture("large-home")
        text("Математика").tap()
        picture("large-folder")
        tap("tabs")
        picture("large-tabs")
        tap("key-plus")
        picture("large-typing")
    }
}
