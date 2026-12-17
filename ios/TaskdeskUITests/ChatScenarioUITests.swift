import XCTest

/// Phase 3 of the chat test matrix (docs/chat-canary.md, #1058): drives the real iOS app in the simulator against a
/// real local Taskdesk server (`scripts/ios-shots.sh`, `TEST_RUNNER_PAIR`, `TEST_RUNNER_API`, `TEST_RUNNER_TOKEN`)
/// through every scenario in `scripts/chat-canary.scenarios.json` with real taps, verifies the server recorded every
/// interaction, and attaches a screenshot of every card type.
final class ChatScenarioUITests: XCTestCase {
    private struct Catalog: Decodable {
        struct Scenario: Decodable {
            let id: String
            let title: String
        }
        let scenarios: [Scenario]
    }

    private static let coveredIds: Set<String> = [
        "text",
        "image-in",
        "file-in",
        "ask-single",
        "ask-multi",
        "ask-input",
        "ask-explain",
        "done-next",
        "media-out",
        "handover",
    ]

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    private func harness() throws -> (pair: String, api: String, token: String) {
        let env = ProcessInfo.processInfo.environment
        guard let pair = env["PAIR"], !pair.isEmpty,
              let api = env["API"], !api.isEmpty,
              let token = env["TOKEN"], !token.isEmpty else {
            throw XCTSkip("Requires TEST_RUNNER_PAIR, TEST_RUNNER_API, TEST_RUNNER_TOKEN (run via scripts/ios-shots.sh).")
        }
        return (pair, api, token)
    }

    private func launch(task id: String, pair: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US", "-demoPair", pair, "-demoOpen", id]
        app.launch()
        return app
    }

    private func attach(_ app: XCUIApplication, _ name: String) {
        let a = XCTAttachment(screenshot: app.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    private func fetchEvents(api: String, token: String, taskId: String) throws -> [[String: Any]] {
        let url = try XCTUnwrap(URL(string: "\(api)/api/tasks/\(taskId)/events"))
        var req = URLRequest(url: url)
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let sem = DispatchSemaphore(value: 0)
        var outData: Data?
        var outErr: Error?
        URLSession.shared.dataTask(with: req) { data, _, err in
            outData = data
            outErr = err
            sem.signal()
        }.resume()
        _ = sem.wait(timeout: .now() + 15)
        if let err = outErr { throw err }
        let data = try XCTUnwrap(outData)
        return (try JSONSerialization.jsonObject(with: data) as? [[String: Any]]) ?? []
    }

    private func waitForServerEvent(api: String, token: String, taskId: String, timeout: TimeInterval = 15, match: ([[String: Any]]) -> Bool) throws {
        let deadline = Date().addingTimeInterval(timeout)
        var last: [[String: Any]] = []
        while Date() < deadline {
            last = (try? fetchEvents(api: api, token: token, taskId: taskId)) ?? []
            if match(last) { return }
            Thread.sleep(forTimeInterval: 0.4)
        }
        XCTFail("Expected server state for \(taskId) not reached within \(Int(timeout))s. Last events: \(last.count)")
    }

    private func findText(_ app: XCUIApplication, containing needle: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", needle)).firstMatch
    }

    private func findButton(_ app: XCUIApplication, containing needle: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label CONTAINS %@", needle)).firstMatch
    }

    /// Waits for the initial server refresh to settle (globe icon appears, developer model strip hides, offline clears)
    /// so SwiftUI layout does not shift mid-tap.
    private func waitUntilSettled(_ app: XCUIApplication) {
        _ = app.buttons["Server browser"].waitForExistence(timeout: 15)
        Thread.sleep(forTimeInterval: 0.5)
    }

    /// Taps a text field, dismisses the simulator's first-run keyboard banner if shown, and types text.
    private func typeInto(_ field: XCUIElement, in app: XCUIApplication, text: String) {
        field.tap()
        let cont = app.buttons["Continue"]
        if cont.waitForExistence(timeout: 2) {
            cont.tap()
            Thread.sleep(forTimeInterval: 0.3)
            field.tap()
        }
        field.typeText(text)
    }

    /// Every scenario in `scripts/chat-canary.scenarios.json` must be covered here.
    func testCatalogCoverage() throws {
        let url = try XCTUnwrap(Bundle(for: ChatScenarioUITests.self).url(forResource: "chat-canary.scenarios", withExtension: "json"))
        let catalog = try JSONDecoder().decode(Catalog.self, from: Data(contentsOf: url))
        let ids = Set(catalog.scenarios.map(\.id))
        let missing = ids.subtracting(Self.coveredIds)
        XCTAssertTrue(missing.isEmpty, "New scenario(s) in scripts/chat-canary.scenarios.json need iOS UI coverage: \(missing.sorted().joined(separator: ", "))")
    }

    /// Scenarios: text, image-in, file-in, handover (rendering Markdown, code, attachments, model switch, done cards).
    func testTextAttachmentsAndHandoverRender() throws {
        let h = try harness()

        // 1. text
        let textApp = launch(task: "canary-text", pair: h.pair)
        XCTAssertTrue(findText(textApp, containing: "CANARY-TEXT-41").waitForExistence(timeout: 20), "text scenario assistant text rendered")
        XCTAssertTrue(findText(textApp, containing: "text ok").waitForExistence(timeout: 10), "text scenario done card rendered")
        attach(textApp, "scenario-text")
        textApp.terminate()

        // 2. image-in + file-in
        let attachApp = launch(task: "canary-attachments", pair: h.pair)
        XCTAssertTrue(findText(attachApp, containing: "ZEBRA-4417").waitForExistence(timeout: 20), "file-in summary rendered")
        XCTAssertTrue(findText(attachApp, containing: "word.txt").waitForExistence(timeout: 10), "attached file chip rendered")
        attach(attachApp, "scenario-attachments")
        attachApp.terminate()

        // 3. handover
        let handoverApp = launch(task: "canary-handover", pair: h.pair)
        XCTAssertTrue(findText(handoverApp, containing: "ORCA-5150").waitForExistence(timeout: 20), "handover code word rendered")
        attach(handoverApp, "scenario-handover")
        handoverApp.terminate()
    }

    /// Scenario: ask-single — tap option "Pear" and verify server receives reply & marks card answered.
    func testAskSingleOptionTap() throws {
        let h = try harness()
        let app = launch(task: "canary-ask-single", pair: h.pair)
        let pear = findButton(app, containing: "Pear")
        XCTAssertTrue(pear.waitForExistence(timeout: 20), "ask-single option Pear visible")
        waitUntilSettled(app)
        attach(app, "scenario-ask-single")
        pear.tap()
        try waitForServerEvent(api: h.api, token: h.token, taskId: "canary-ask-single") { events in
            let answered = events.contains { ($0["id"] as? String) == "cs2" && ($0["answered"] as? Bool) == true }
            let replied = events.contains { ($0["kind"] as? String) == "user" && (($0["text"] as? String) ?? "").contains("Pear") }
            return answered && replied
        }
        app.terminate()
    }

    /// Scenario: ask-multi — tick "Red" and "Blue", tap "Send 2", verify combined reply on server.
    func testAskMultiSelectionAndSend() throws {
        let h = try harness()
        let app = launch(task: "canary-ask-multi", pair: h.pair)
        let red = findButton(app, containing: "Red")
        let blue = findButton(app, containing: "Blue")
        XCTAssertTrue(red.waitForExistence(timeout: 20), "ask-multi Red visible")
        XCTAssertTrue(blue.waitForExistence(timeout: 10), "ask-multi Blue visible")
        waitUntilSettled(app)
        red.tap()
        blue.tap()
        let send = findButton(app, containing: "Send 2")
        XCTAssertTrue(send.waitForExistence(timeout: 10), "ask-multi Send 2 button visible")
        attach(app, "scenario-ask-multi")
        send.tap()
        try waitForServerEvent(api: h.api, token: h.token, taskId: "canary-ask-multi") { events in
            let answered = events.contains { ($0["id"] as? String) == "cm2" && ($0["answered"] as? Bool) == true }
            let replied = events.contains { e in
                guard (e["kind"] as? String) == "user", let t = e["text"] as? String else { return false }
                return t.contains("Red") && t.contains("Blue")
            }
            return answered && replied
        }
        app.terminate()
    }

    /// Scenario: ask-input — type "TYPED-9931" in reply box, tap Send, verify server receives answer.
    func testAskInputTypedAnswer() throws {
        let h = try harness()
        let app = launch(task: "canary-ask-input", pair: h.pair)
        XCTAssertTrue(findText(app, containing: "Canary: type the code").waitForExistence(timeout: 20), "ask-input card visible")
        waitUntilSettled(app)
        attach(app, "scenario-ask-input")
        let box = app.textFields["composer-input"]
        XCTAssertTrue(box.waitForExistence(timeout: 10), "reply box visible")
        XCTAssertEqual(box.placeholderValue, "Code", "ask-input custom placeholder shown")
        typeInto(box, in: app, text: "TYPED-9931")
        let send = app.buttons["composer-send"]
        XCTAssertTrue(send.waitForExistence(timeout: 10), "Send button visible")
        send.tap()
        try waitForServerEvent(api: h.api, token: h.token, taskId: "canary-ask-input") { events in
            let answered = events.contains { ($0["id"] as? String) == "ci2" && ($0["answered"] as? Bool) == true }
            let replied = events.contains { ($0["kind"] as? String) == "user" && (($0["text"] as? String) ?? "").contains("TYPED-9931") }
            return answered && replied
        }
        app.terminate()
    }

    /// Scenario: ask-explain — verify card_answer renders inside open card, tap "?" to open AskField and send a question,
    /// confirm card stays open, then pick "Plan A".
    func testAskExplainCardAnswerAndPick() throws {
        let h = try harness()
        let app = launch(task: "canary-ask-explain", pair: h.pair)
        XCTAssertTrue(findText(app, containing: "EXPLAIN-OK-62").waitForExistence(timeout: 20), "card_answer rendered inside open ask card")
        waitUntilSettled(app)
        attach(app, "scenario-ask-explain")

        // Tap "?" on the first option, send a question via AskField, verify the card stays open
        let askBtn = app.buttons["Ask about this option"].firstMatch
        XCTAssertTrue(askBtn.waitForExistence(timeout: 10), "explain ? button visible")
        askBtn.tap()
        let field = app.textFields["ask-field-input"]
        XCTAssertTrue(field.waitForExistence(timeout: 10), "AskField text field opened")
        typeInto(field, in: app, text: "More details?")
        let sendField = app.buttons["ask-field-send"]
        XCTAssertTrue(sendField.waitForExistence(timeout: 10), "AskField Send button visible")
        sendField.tap()
        try waitForServerEvent(api: h.api, token: h.token, taskId: "canary-ask-explain") { events in
            let hasCardQ = events.contains { ($0["kind"] as? String) == "user" && $0["cardQ"] != nil }
            let stillOpen = events.contains { ($0["id"] as? String) == "ce2" && ($0["answered"] as? Bool) != true }
            return hasCardQ && stillOpen
        }

        // Card is still open: pick Plan A
        Thread.sleep(forTimeInterval: 0.5)
        let planA = findButton(app, containing: "Plan A")
        XCTAssertTrue(planA.waitForExistence(timeout: 10), "Plan A still hittable after explain")
        planA.tap()
        try waitForServerEvent(api: h.api, token: h.token, taskId: "canary-ask-explain") { events in
            let answered = events.contains { ($0["id"] as? String) == "ce2" && ($0["answered"] as? Bool) == true }
            let replied = events.contains { ($0["kind"] as? String) == "user" && $0["cardQ"] == nil && (($0["text"] as? String) ?? "").contains("Plan A") }
            return answered && replied
        }
        app.terminate()
    }

    /// Scenario: done-next — tap next step "Send the code", verify server records chosen step and reply.
    func testDoneNextStepTap() throws {
        let h = try harness()
        let app = launch(task: "canary-done-next", pair: h.pair)
        let step = findButton(app, containing: "Send the code")
        XCTAssertTrue(step.waitForExistence(timeout: 20), "done-next step button visible")
        waitUntilSettled(app)
        attach(app, "scenario-done-next")
        step.tap()
        try waitForServerEvent(api: h.api, token: h.token, taskId: "canary-done-next") { events in
            let picked = events.contains { ($0["id"] as? String) == "cn2" && ($0["chosen"] as? Int) == 0 }
            let replied = events.contains { ($0["kind"] as? String) == "user" && (($0["text"] as? String) ?? "").contains("NEXT-STEP-5521") }
            return picked && replied
        }
        app.terminate()
    }

    /// Scenario: media-out — verify image loads from /media, tap to open full-screen MediaViewer, then close.
    func testMediaOutPreviewAndViewer() throws {
        let h = try harness()
        let app = launch(task: "canary-media-out", pair: h.pair)
        XCTAssertTrue(findText(app, containing: "media ok").waitForExistence(timeout: 20), "media-out done card visible")
        let img = app.descendants(matching: .any)["media-image"].firstMatch
        XCTAssertTrue(img.waitForExistence(timeout: 20), "card image loaded from /media")
        waitUntilSettled(app)
        XCTAssertGreaterThan(img.frame.width, 20)
        XCTAssertGreaterThan(img.frame.height, 20)
        attach(app, "scenario-media-out")
        img.tap()
        let close = app.buttons["Close"]
        XCTAssertTrue(close.waitForExistence(timeout: 10), "full-screen MediaViewer opened")
        attach(app, "scenario-media-viewer")
        close.tap()
        app.terminate()
    }
}
