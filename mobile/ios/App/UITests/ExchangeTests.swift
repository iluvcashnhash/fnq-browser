import UIKit
import XCTest

/// The app against a made-up computer on this machine (`crates/fnq-phone/examples/desk.rs`): the real core on both sides, and a real connection.
/// The simulator has no camera, so the code comes as text.
extension UITests {
    /// Swipes until it is there to be touched, and does not lie under the bar below.
    @discardableResult func reach(_ id: String, _ line: UInt = #line) -> XCUIElement { uncover(app.descendants(matching: .any)[id].firstMatch, line) }
    @discardableResult func uncover(_ e: XCUIElement, _ line: UInt) -> XCUIElement {
        wait(e, 20, line)
        let bars = ["scan", "use-code", "exchange-now", "break-off", "address"].map { app.descendants(matching: .any)[$0].firstMatch }
        for _ in 0..<8 {
            let end = bars.filter { $0.exists && $0.identifier != e.identifier }.map(\.frame.minY).min() ?? app.frame.maxY
            if e.isHittable, e.frame.maxY <= end { break }
            app.swipeUp(velocity: .slow)
        }
        return e
    }
    func useCode(_ word: String, _ port: UInt16) {
        let code = orderText(word, port: port)
        XCTAssert(code.hasPrefix("FNQ1."), "the desk on \(port) gives no code")
        UIPasteboard.general.string = code
        let field = reach("code-field")
        field.tap()
        Thread.sleep(forTimeInterval: 1)
        // As a person does it: the field is pressed until the menu comes.
        let paste = app.descendants(matching: .any).matching(NSPredicate(format: "label IN {'Paste', 'Вставить'}")).firstMatch
        for _ in 0..<3 where !paste.exists { field.press(forDuration: 1.2); _ = paste.waitForExistence(timeout: 3) }
        wait(paste).tap()
        picture("code-pasted")
        tap("use-code")
    }
    func seeTrouble(_ part: String, _ line: UInt = #line) {
        let trouble = app.descendants(matching: .any)["exchange-trouble"].firstMatch
        wait(trouble, 40, line)
        expectation(for: NSPredicate(format: "label CONTAINS %@", part), evaluatedWith: trouble)
        waitForExpectations(timeout: 40)
    }
    func make(folder: String, card: String, _ port: UInt16) -> String {
        struct Made: Decodable { struct One: Decodable { let id: String }; let ok: One }
        let made = try? JSONDecoder().decode(Made.self, from: Data(order(#"{"op":"folder_create","name":"\#(folder)"}"#, port: port).utf8))
        XCTAssertNotNil(made, "the desk on \(port) does not answer")
        let id = made?.ok.id ?? ""
        let answer = order(#"{"op":"card_create","folder":"\#(id)","parent":null,"title":"\#(card)","body":"старый текст","x":0,"y":0,"color":null,"w":null,"h":null,"art":null,"source":null}"#, port: port)
        XCTAssert(answer.hasPrefix(#"{"ok""#), answer)
        return id
    }
    func cards(of folder: String, _ port: UInt16) -> String { order(#"{"op":"card_list","folder":"\#(folder)","trashed":false,"offset":0}"#, port: port) }

    func testExchangesWithAComputer() throws {
        let port: UInt16 = 47201
        let theirs = make(folder: "С компьютера", card: "Карточка компьютера", port)
        launch(more: ["-fnq-rest", "2"])
        wait(text("Математика"))
        tap("connect")
        picture("link-1-connect")
        try audit("connect")
        tap("scan")
        wait(app.descendants(matching: .any)["no-camera"].firstMatch)
        picture("link-2-no-camera")
        tap("close-sheet")
        let name = reach("phone-name")
        name.tap()
        name.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 10) + "Карманный\n")
        app.swipeUp()
        picture("link-3-form")

        useCode("nowhere", port)
        seeTrouble("Компьютер не отвечает")
        wait(app.descendants(matching: .any)["phone-settings"].firstMatch)
        picture("link-4-unreachable")
        useCode("old", port)
        seeTrouble("Связь прервалась")
        picture("link-5-old-code")

        // The computer thinks for long. The app goes on meanwhile, and the person breaks it off.
        _ = order("hold", port: port)
        useCode("code", port)
        wait(app.descendants(matching: .any)["exchange-runs"].firstMatch)
        picture("link-6-running")
        try audit("running")
        tap("close-link")
        text("Космос").tap()
        wait(text("Туманность Ориона"))
        tap("key-more")
        wait(text("Идёт обмен"))
        picture("link-7-more")
        tap("open-link")
        tap("break-off")
        seeTrouble("Обмен прерван")
        picture("link-8-broken-off")
        XCTAssertFalse(order(#"{"op":"folder_list"}"#, port: port).contains("Математика"))
        _ = order("open", port: port)

        useCode("code", port)
        wait(app.descendants(matching: .any)["exchange-result"].firstMatch, 60)
        picture("link-9-done")
        try audit("done")
        // Both directions: what the phone had is on the computer, and the other way round.
        XCTAssert(order(#"{"op":"folder_list"}"#, port: port).contains("Математика"))
        XCTAssert(order("reports", port: port).contains("Карманный"))
        tap("close-link")
        tap("star")
        reachText("С компьютера").tap()
        picture("link-10-folder")
        tap("key-board")
        if app.descendants(matching: .any)["as-list"].firstMatch.waitForExistence(timeout: 5) { see(app.webViews.staticTexts["Карточка компьютера"]); picture("link-11-board"); tap("as-list") }
        wait(text("Карточка компьютера"))
        tap("address")
        wait(app.descendants(matching: .any)["typing"].firstMatch).typeText("Привет с телефона")
        tap("send")
        wait(text("Привет с телефона"))
        XCTAssertFalse(cards(of: theirs, port).contains("Привет с телефона"))

        // By itself, when the app is opened again.
        _ = make(folder: "Потом", card: "Ещё одна", port)
        XCUIDevice.shared.press(.home)
        Thread.sleep(forTimeInterval: 4)
        app.activate()
        for _ in 0..<40 where !cards(of: theirs, port).contains("Привет с телефона") { Thread.sleep(forTimeInterval: 0.5) }
        XCTAssert(cards(of: theirs, port).contains("Привет с телефона"))
        XCTAssertFalse(app.descendants(matching: .any)["toast"].exists)
        tap("star")
        reachText("Потом")
        picture("link-12-by-itself")

        // Undoing is only for the phone.
        tap("key-more"); tap("open-link")
        picture("link-13-connected")
        try audit("connected")
        reach("undo-exchange").tap()
        wait(app.alerts.firstMatch)
        picture("link-14-undo")
        app.alerts.buttons["Отменить обмен"].tap()
        wait(app.descendants(matching: .any)["exchange-undone"].firstMatch)
        picture("link-15-undone")
        XCTAssert(order(#"{"op":"folder_list"}"#, port: port).contains("Потом"))
        tap("close-link"); tap("star")
        XCTAssertFalse(text("Потом").waitForExistence(timeout: 2))

        // A computer that is not there any more.
        _ = order("close", port: port)
        tap("key-more"); tap("open-link"); tap("exchange-now")
        seeTrouble("Компьютер не отвечает")
        picture("link-16-gone")
        reach("forget-computer").tap()
        wait(app.alerts.firstMatch)
        picture("link-17-forget")
        app.alerts.buttons["Забыть компьютер"].tap()
        wait(app.descendants(matching: .any)["scan"].firstMatch)
        XCTAssertEqual(unnamed, [])
    }
    @discardableResult func reachText(_ label: String, _ line: UInt = #line) -> XCUIElement {
        uncover(text(label), line)
    }

    func testExchangesInEnglishAndKeepsBothTexts() throws {
        let port: UInt16 = 47202
        let theirs = make(folder: "Trip", card: "Packing", port)
        launch("en")
        wait(text("Where to"))
        tap("connect")
        picture("en-link-1-connect")
        useCode("nowhere", port)
        seeTrouble("does not answer")
        picture("en-link-2-unreachable")
        useCode("code", port)
        wait(app.descendants(matching: .any)["exchange-result"].firstMatch, 60)
        picture("en-link-3-done")
        tap("close-link"); tap("star")
        reachText("Trip").tap()
        tap("key-board")
        if app.descendants(matching: .any)["as-list"].firstMatch.waitForExistence(timeout: 5) { tap("as-list") }
        wait(text("Packing")).tap()
        let field = wait(app.descendants(matching: .any)["card-text"].firstMatch)
        field.tap()
        field.typeText("PHONE ")
        // The computer changes the same line, and the exchange comes while the card is open.
        struct List: Decodable { struct Page: Decodable { let cards: [One] }; struct One: Decodable { let id: String; let rev: Int }; let ok: Page }
        let card = try JSONDecoder().decode(List.self, from: Data(cards(of: theirs, port).utf8)).ok.cards[0]
        XCTAssert(order(#"{"op":"card_save","id":"\#(card.id)","rev":\#(card.rev),"title":"Packing","body":"COMPUTER"}"#, port: port).contains("COMPUTER"))
        tap("close-sheet")
        tap("key-more"); tap("open-link"); tap("exchange-now")
        let result = wait(app.descendants(matching: .any)["exchange-result"].firstMatch, 60)
        XCTAssert(result.label.contains("two now: 1"), result.label)
        picture("en-link-4-both")
        let both = cards(of: theirs, port)
        XCTAssert(both.contains("PHONE") && both.contains("COMPUTER"), both)
        _ = order("hold", port: port)
        tap("exchange-now")
        wait(app.descendants(matching: .any)["exchange-runs"].firstMatch)
        picture("en-link-5-running")
        tap("break-off")
        seeTrouble("broken off")
        reach("undo-exchange").tap()
        wait(app.alerts.firstMatch)
        picture("en-link-6-undo")
        app.alerts.buttons["Cancel"].tap()
    }

    /// The largest usual letters, a "no" at the computer, and an app that is put away in the middle.
    func testExchangesWithLargeLettersAndInTheBackground() {
        let port: UInt16 = 47203
        launch("ru", more: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"])
        wait(text("Математика"))
        reach("connect").tap()
        picture("large-link-1-connect")
        useCode("code", port)
        wait(app.descendants(matching: .any)["exchange-result"].firstMatch, 60)
        picture("large-link-2-done")
        _ = order("hold", port: port)
        tap("exchange-now")
        wait(app.descendants(matching: .any)["exchange-runs"].firstMatch)
        picture("large-link-3-running")
        XCUIDevice.shared.press(.home)
        Thread.sleep(forTimeInterval: 50)
        app.activate()
        // How long the system lets an app go on is its own business, also in a simulator. So this is told and not demanded.
        let trouble = app.descendants(matching: .any)["exchange-trouble"].firstMatch
        let ended = trouble.waitForExistence(timeout: 10)
        print("AUDIT background: \(ended ? "ended, \(trouble.label)" : "it still runs after 50 seconds")")
        picture("large-link-4-background")
        if !ended { tap("break-off"); wait(trouble, 40) }
        _ = order("open", port: port)
        reach("exchange-now").tap()
        wait(app.descendants(matching: .any)["exchange-result"].firstMatch, 60)
    }
}
