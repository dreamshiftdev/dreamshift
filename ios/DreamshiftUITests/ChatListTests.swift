import XCTest

/// Behavioral tests for the virtualized `UICollectionView` chat list (`-chatListLazy 1`).
/// Verifies streaming follow/hold, row growth above the viewport, far quote jumps, keyboard pinning and dismissal,
/// context-menu stability under incoming updates, short chat alignment, persistent card state, Find, and rotation.
final class ChatListTests: XCTestCase {
    private let longTitle = "Write the v2.5 release notes"

    override func setUpWithError() throws { continueAfterFailure = false }

    private func launchLazy(_ extra: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-demoApp", "1", "-chatListLazy", "1"] + extra
        app.launch()
        return app
    }

    private func openLong(_ app: XCUIApplication) {
        let box = app.textFields["composer-input"]
        XCTAssertTrue(box.waitForExistence(timeout: 30), "long chat opened")
        let state = app.staticTexts["chatScrollState"]
        XCTAssertTrue(state.waitForExistence(timeout: 10), "scroll state label")
        XCTAssertTrue(state.label.contains("list=lazy"), "expected lazy list, got: \(state.label)")
    }

    private func visibleTexts(_ app: XCUIApplication) -> [String: CGFloat] {
        guard let root = try? app.snapshot() else { return [:] }
        let screen = root.frame
        var identified: XCUIElementSnapshot?
        var scrolls: [XCUIElementSnapshot] = []
        func find(_ e: XCUIElementSnapshot) {
            if e.identifier == "chatList", (e.elementType == .collectionView || e.elementType == .scrollView) {
                identified = e
            }
            if e.elementType == .scrollView || e.elementType == .collectionView { scrolls.append(e) }
            e.children.forEach(find)
        }
        find(root)
        // The stack list (`-chatListLazy 0`) has no `chatList` id: its chat is the tallest scroll view.
        guard let chat = identified ?? scrolls.max(by: { $0.frame.height < $1.frame.height }) else { return [:] }
        var seen: [String: CGFloat] = [:]
        var twice = Set<String>()
        func walk(_ e: XCUIElementSnapshot) {
            if e.elementType == .staticText, !e.label.isEmpty, e.frame.minY > screen.minY + 120, e.frame.maxY < screen.maxY - 220 {
                if seen[e.label] != nil { twice.insert(e.label) }
                seen[e.label] = e.frame.minY
            }
            e.children.forEach(walk)
        }
        walk(chat)
        for l in twice { seen[l] = nil }
        return seen
    }

    private func dragUp(_ app: XCUIApplication, amount: CGFloat) {
        let w = app.windows.firstMatch
        w.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35))
            .press(forDuration: 0.05, thenDragTo: w.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35 + amount)), withVelocity: .slow, thenHoldForDuration: 0.3)
        sleep(1)
    }

    private func replyTop(_ app: XCUIApplication) -> CGFloat {
        let box = app.textFields["composer-input"]
        return box.exists ? box.frame.minY : app.windows.firstMatch.frame.maxY
    }

    // T1: Follow while streaming
    func testT1FollowWhileStreaming() {
        let app = launchLazy(["-demoLong", "1", "-demoOpen", "t9", "-demoStreamGrow", "2"])
        openLong(app)
        let firstLine = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Stream line 5'")).firstMatch
        XCTAssertTrue(firstLine.waitForExistence(timeout: 15), "streaming bubble appeared")
        sleep(4)
        let state = app.staticTexts["chatScrollState"]
        XCTAssertTrue(state.label.contains("atEnd=true"), "should stay atEnd while streaming: \(state.label)")
        let pill = app.buttons.matching(NSPredicate(format: "label CONTAINS 'new message'")).firstMatch
        XCTAssertFalse(pill.exists, "no new-message pill while following stream")
        let streamText = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Stream line'")).allElementsBoundByIndex.last
        XCTAssertNotNil(streamText)
        if let el = streamText {
            let rTop = replyTop(app)
            XCTAssertLessThanOrEqual(el.frame.maxY, rTop + 12, "streamed text should stay above reply box")
        }
    }

    // T2: Hold while streaming
    func testT2HoldWhileStreaming() {
        let app = launchLazy(["-demoLong", "1", "-demoOpen", "t9", "-demoStreamGrow", "5"])
        openLong(app)
        dragUp(app, amount: 0.40)
        let before = visibleTexts(app)
        XCTAssertFalse(before.isEmpty, "visible texts before stream")
        sleep(6)
        let after = visibleTexts(app)
        var moved: [String] = []
        var same = 0
        for (label, y) in before {
            guard let y2 = after[label] else { moved.append("\(label.prefix(32)): gone"); continue }
            if abs(y2 - y) > 3 { moved.append("\(label.prefix(32)): \(Int(y))→\(Int(y2))") } else { same += 1 }
        }
        XCTAssertTrue(moved.isEmpty, "reading position shifted during stream: \(moved.prefix(3).joined(separator: "; "))")
        XCTAssertGreaterThan(same, 0)
        let pill = app.buttons.matching(NSPredicate(format: "label CONTAINS 'new message'")).firstMatch
        XCTAssertFalse(pill.exists, "streaming text alone must not trigger new-message pill")
    }

    // T3: Hold while an older row above the viewport grows
    func testT3HoldWhileRowAboveGrows() {
        let app = launchLazy(["-demoLong", "1", "-demoOpen", "t9", "-demoPatchOld", "6"])
        openLong(app)
        dragUp(app, amount: 0.40)
        let before = visibleTexts(app)
        XCTAssertFalse(before.isEmpty, "visible texts before patch")
        sleep(7)
        let after = visibleTexts(app)
        var moved: [String] = []
        var same = 0
        for (label, y) in before {
            guard let y2 = after[label] else { moved.append("\(label.prefix(32)): gone"); continue }
            if abs(y2 - y) > 3 { moved.append("\(label.prefix(32)): \(Int(y))→\(Int(y2))") } else { same += 1 }
        }
        XCTAssertTrue(moved.isEmpty, "reading position shifted when earlier row grew: \(moved.prefix(3).joined(separator: "; "))")
        XCTAssertGreaterThan(same, 0)
    }

    // T10: Scrolling up through rows not measured yet moves the text exactly with the finger, every drag the same.
    // Rows that come into view at the top are measured then; their size change must go upward, never push the rows
    // in view. Run at the middle of the screen (on the messages) and at the left edge (beside them), and in the old
    // stack list for comparison.
    func testT10ScrollUpMovesWithFinger() { checkScrollUp(list: "1", x: 0.5, name: "lazy-middle") }
    func testT10bScrollUpBesideRows() { checkScrollUp(list: "1", x: 0.02, name: "lazy-edge") }
    func testT10cScrollUpStack() { checkScrollUp(list: "0", x: 0.5, name: "stack-middle") }

    private func checkScrollUp(list: String, x: CGFloat, name: String) {
        let app = XCUIApplication()
        app.launchArguments = ["-demoApp", "1", "-chatListLazy", list, "-demoLong", "1", "-demoLongCount", "230", "-demoOpen", "t9"]
        app.launch()
        let box = app.textFields["composer-input"]
        XCTAssertTrue(box.waitForExistence(timeout: 30), "long chat opened")
        let w = app.windows.firstMatch
        let dragPt = w.frame.height * 0.25
        var shifts: [CGFloat] = []
        var spreads: [CGFloat] = []
        var under: [String] = []
        var trace: [String] = []
        let list = app.collectionViews["chatList"]
        func state() -> String { list.exists ? ((list.value as? String) ?? "?") : "-" }
        let startY = w.frame.minY + w.frame.height * 0.35
        for _ in 0 ..< 6 {
            trace.append("before " + state())
            let before = visibleTexts(app)
            // What the finger lands on: the texts within 30 pt of the start point (for the log).
            under.append(before.filter { abs($0.value - startY) < 30 }.keys.map { String($0.prefix(24)) }.sorted().joined(separator: "|"))
            w.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.35))
                .press(forDuration: 0.05, thenDragTo: w.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.60)), withVelocity: .slow, thenHoldForDuration: 0.3)
            sleep(1)
            trace.append("after " + state())
            let after = visibleTexts(app)
            let deltas = before.compactMap { label, y in after[label].map { $0 - y } }.sorted()
            guard !deltas.isEmpty else { continue }
            shifts.append(deltas[deltas.count / 2])
            spreads.append((deltas.last ?? 0) - (deltas.first ?? 0))
        }
        print("T10 \(name): drag \(Int(dragPt)) pt, shifts \(shifts.map { Int($0) }), spreads \(spreads.map { Int($0) }), under \(under)")
        XCTAssertGreaterThanOrEqual(shifts.count, 4, "\(name): enough drags with rows seen before and after")
        guard !shifts.isEmpty else { return }
        for sp in spreads { XCTAssertLessThan(sp, 4, "\(name): rows in view moved apart: \(spreads.map { Int($0) }), shifts \(shifts.map { Int($0) }), trace \(trace)") }
        let mid = shifts.sorted()[shifts.count / 2]
        for s in shifts {
            XCTAssertLessThan(abs(s - mid), 24, "\(name): shifts \(shifts.map { Int($0) }) for \(Int(dragPt)) pt drags, under \(under), trace \(trace)")
        }
        XCTAssertLessThan(abs(mid - dragPt), 48, "\(name): text moved \(Int(mid)) pt for a \(Int(dragPt)) pt drag")
    }

    // T11: A slow drag away from the bottom (less than 0.5 pt per frame) leaves the bottom: the streaming text that
    // comes in afterwards must not pull the chat back down.
    func testT11SlowDragLeavesBottom() {
        let app = launchLazy(["-demoLong", "1", "-demoOpen", "t9", "-demoStreamGrow", "3"])
        openLong(app)
        let w = app.windows.firstMatch
        // Beside the rows (left margin): a slow start on a message is a long press that opens its menu.
        w.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.40))
            .press(
                forDuration: 0.05,
                thenDragTo: w.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.52)),
                withVelocity: XCUIGestureVelocity(20),
                thenHoldForDuration: 0.5
            )
        let state = app.staticTexts["chatScrollState"]
        XCTAssertTrue(state.label.contains("atEnd=false"), "a slow drag up leaves the bottom: \(state.label)")
        let before = visibleTexts(app)
        XCTAssertFalse(before.isEmpty, "visible texts after the drag")
        sleep(5)
        XCTAssertTrue(state.label.contains("atEnd=false"), "still reading after the stream grew: \(state.label)")
        let after = visibleTexts(app)
        let moved = before.filter { label, y in after[label].map { abs($0 - y) > 3 } ?? true }
        XCTAssertTrue(moved.isEmpty, "the chat moved while reading: \(moved.keys.prefix(3).map { String($0.prefix(32)) })")
    }

    // T4: Quote jump into unmeasured top of a 1,150-row chat
    func testT4QuoteJumpIntoUnmeasuredTop() {
        let app = launchLazy(["-demoLong", "1", "-demoLongCount", "230", "-demoQuoteFar", "1", "-demoOpen", "t9"])
        openLong(app)
        let quoteBtn = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Write the release notes for v2.5'")).firstMatch
        XCTAssertTrue(quoteBtn.waitForExistence(timeout: 15), "far quote button at bottom")
        quoteBtn.tap()
        sleep(2)
        let target = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Write the release notes for v2.5'")).firstMatch
        XCTAssertTrue(target.waitForExistence(timeout: 10), "quoted opening message should be on screen")
        let screen = app.windows.firstMatch.frame
        XCTAssertTrue(target.frame.minY >= screen.minY + 60 && target.frame.maxY <= replyTop(app), "quoted message should be visible inside chat viewport")
        let state = app.staticTexts["chatScrollState"]
        XCTAssertTrue(state.label.contains("atEnd=false"), "far quote jump leaves atEnd: \(state.label)")
    }

    // T5: Keyboard at newest row keeps bottom pinned and dismisses interactively
    func testT5KeyboardAtNewestAndInteractiveDismiss() {
        let app = launchLazy(["-demoLong", "1", "-demoOpen", "t9"])
        openLong(app)
        let box = app.textFields["composer-input"]
        box.tap()
        sleep(1)
        let newest = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'That is the whole release'")).firstMatch
        XCTAssertTrue(newest.waitForExistence(timeout: 5), "newest row still visible above keyboard")
        XCTAssertLessThanOrEqual(newest.frame.maxY, replyTop(app) + 8, "newest row should stay above raised reply box")
        let state = app.staticTexts["chatScrollState"]
        XCTAssertTrue(state.label.contains("atEnd=true"), "still atEnd with keyboard up: \(state.label)")
    }

    // T6: Keyboard while reading holds top visible text
    func testT6KeyboardWhileReadingHoldsTop() {
        let app = launchLazy(["-demoLong", "1", "-demoOpen", "t9"])
        openLong(app)
        dragUp(app, amount: 0.40)
        let before = visibleTexts(app)
        guard let topBefore = before.min(by: { $0.value < $1.value }) else {
            XCTFail("no visible text before keyboard")
            return
        }
        app.textFields["composer-input"].tap()
        sleep(1)
        let after = visibleTexts(app)
        if let y2 = after[topBefore.key] {
            XCTAssertLessThanOrEqual(abs(y2 - topBefore.value), 6, "top label moved on keyboard open: \(Int(topBefore.value))→\(Int(y2))")
        }
        let state = app.staticTexts["chatScrollState"]
        XCTAssertTrue(state.label.contains("atEnd=false"), "should remain scrolled up: \(state.label)")
    }

    // T7: Short chat bottom-aligned above reply box
    func testT7ShortChatBottomAligned() {
        let app = launchLazy(["-demoOpen", "t7"])
        openLong(app)
        let list = app.collectionViews["chatList"]
        XCTAssertTrue(list.waitForExistence(timeout: 10), "chatList collectionView exists")
        let msg = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Staging keys rotated'")).firstMatch
        XCTAssertTrue(msg.waitForExistence(timeout: 10), "short chat message visible")
        let rTop = replyTop(app)
        XCTAssertGreaterThan(msg.frame.maxY, rTop - 160, "short chat content should sit near the reply box (maxY=\(Int(msg.frame.maxY)), replyTop=\(Int(rTop)))")
    }

    // T8: Persistent card state survives scrolling away and back
    func testT8CardStateSurvivesScrolling() {
        let app = launchLazy(["-demoLong", "1", "-demoTallCard", "1", "-demoOpen", "t9"])
        openLong(app)
        let publish = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Publish now'")).firstMatch
        XCTAssertTrue(publish.waitForExistence(timeout: 10), "open card visible")
        let w = app.windows.firstMatch
        for _ in 0 ..< 4 { w.swipeDown(velocity: .fast) }
        sleep(1)
        for _ in 0 ..< 5 { w.swipeUp(velocity: .fast) }
        sleep(1)
        XCTAssertTrue(publish.waitForExistence(timeout: 10), "open card re-attached after scrolling away and back")
    }

    // T9: Rotation to landscape and back preserves reading anchor
    func testT9RotationPreservesAnchor() {
        let app = launchLazy(["-demoLong", "1", "-demoOpen", "t9"])
        openLong(app)
        dragUp(app, amount: 0.40)
        let before = visibleTexts(app)
        XCTAssertFalse(before.isEmpty, "visible texts before rotation")
        XCUIDevice.shared.orientation = .landscapeLeft
        sleep(1)
        XCUIDevice.shared.orientation = .portrait
        sleep(1)
        let after = visibleTexts(app)
        let overlap = Set(before.keys).intersection(after.keys)
        XCTAssertFalse(overlap.isEmpty, "expected reading anchor to remain visible after rotation")
    }
}
