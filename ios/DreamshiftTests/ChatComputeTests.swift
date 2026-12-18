import XCTest
@testable import Dreamshift

/// The open chat's one pass (ChatModel.compute, run off the main actor for a load) and how a changed load waits while
/// the person types (ChatModel.holdFor).
final class ChatComputeTests: XCTestCase {
    private func ev(_ id: String, _ kind: String, _ text: String, by: String? = nil) -> ChatEvent {
        ChatEvent(id: id, at: 1, kind: kind, text: text, by: by)
    }

    func testComputeIsPureAndRunsOffTheMainActor() async {
        let events = [ev("1", "user", "Hi", by: "person"), ev("2", "assistant", "Hello there")]
        let input = ChatInput(me: "alice")
        let onMain = ChatModel.compute(events, input, quotable: [:])
        let off = await Task.detached { ChatModel.compute(events, input, quotable: [:]) }.value
        XCTAssertEqual(onMain.d, off.d)
        XCTAssertEqual(onMain.d.rows.map(\.id), ["1", "2"])
        XCTAssertEqual(onMain.d.replyCount, 1)
        XCTAssertTrue(onMain.d.lastIsAssistant)
        XCTAssertEqual(Set(onMain.cache.keys), ["1", "2"], "the quotable checks come back for the next pass")
    }

    func testTheOutboxShowsAfterTheChat() {
        let sending = ChatOutgoing(event: ev("local-1", "user", "On my way", by: "person"), before: 0)
        let d = ChatModel.compute([ev("2", "assistant", "Hello")], ChatInput(outbox: [sending]), quotable: [:]).d
        XCTAssertEqual(d.rows.map(\.id), ["2", "local-1"])
    }

    func testSettledDropsTheRepliesTheChatShows() {
        let a = ChatOutgoing(event: ev("local-a", "user", "first", by: "person"), before: 0)
        let b = ChatOutgoing(event: ev("local-b", "user", "second", by: "person"), before: 0)
        XCTAssertEqual(ChatModel.settled([a, b], events: [ev("9", "user", "first", by: "person")]).map(\.id), ["local-b"])
        XCTAssertEqual(ChatModel.settled([], events: [ev("9", "user", "first")]), [])
        var accepted = b
        accepted.accepted = true
        XCTAssertEqual(ChatModel.settled([accepted], events: [ev("9", "user", "edited on the way", by: "person")]), [],
                       "one more reply of the person than when it was sent")
    }

    func testHoldWaitsForTheGapAndAPauseInTheKeys() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        // Nothing shown for long, no key for long: at once.
        XCTAssertEqual(ChatModel.holdFor(now: now, appliedAt: .distantPast, lastKeyAt: .distantPast), 0)
        // A change shown 0.5 s ago: 1.5 s more.
        XCTAssertEqual(ChatModel.holdFor(now: now, appliedAt: now.addingTimeInterval(-0.5), lastKeyAt: .distantPast), 1.5, accuracy: 0.001)
        // A key 0.1 s ago: 0.2 s more.
        XCTAssertEqual(ChatModel.holdFor(now: now, appliedAt: .distantPast, lastKeyAt: now.addingTimeInterval(-0.1)), 0.2, accuracy: 0.001)
        // Both: the longer wait.
        XCTAssertEqual(ChatModel.holdFor(now: now, appliedAt: now.addingTimeInterval(-1.9), lastKeyAt: now.addingTimeInterval(-0.05)), 0.25, accuracy: 0.001)
    }
}
