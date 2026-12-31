import XCTest
@testable import Dreamshift

/// Reply typed in a notification (Push.perform): a text that did not get through is never lost. Without an answer it
/// waits in the chat as "Not sent" (MessageOutbox); refused by the server it goes into the chat's reply box.
@MainActor
final class PushReplyTests: XCTestCase {
    private let taskId = "push-reply-\(UUID().uuidString)"
    private var serverBefore: String?
    private var demoPairBefore: Any?
    private var paired: Pairing?
    private var file: URL!

    override func setUp() async throws {
        file = FileManager.default.temporaryDirectory.appendingPathComponent("outbox-\(UUID().uuidString).json")
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: file)
        for item in MessageOutbox.shared.items where item.taskId == taskId { MessageOutbox.shared.remove(item.id) }
        Drafts.set(taskId, "")
        guard let paired else { return }
        _ = Servers.drop(paired.id)
        Servers.setCurrent(serverBefore)
        UserDefaults.standard.set(demoPairBefore, forKey: "demoPair")
    }

    /// Makes a local test server the current one. A pairing straight to 127.0.0.1 only loads for the test harness.
    private func pair(port: Int) -> Pairing {
        serverBefore = Servers.currentId
        demoPairBefore = UserDefaults.standard.object(forKey: "demoPair")
        UserDefaults.standard.set("unit-test", forKey: "demoPair")
        let p = Pairing(host: "127.0.0.1", port: port, token: String(repeating: "a", count: 32))
        p.save()
        paired = p
        return p
    }

    func testReplyIsKeptWhileItGoesOutAndLeavesOnceSent() async throws {
        let taskId = taskId
        let seen = Locked<(key: String?, item: MessageOutbox.Item?)>((nil, nil))
        let server = try LocalHTTPStub { req in
            guard req.path == "/api/tasks/\(taskId)/reply" else { return .reply(status: 200, headers: [:], body: "{}") }
            let item = DispatchQueue.main.sync { MainActor.assumeIsolated { MessageOutbox.shared.items.first { $0.taskId == taskId } } }
            seen.withLock { $0 = (req.headers["idempotency-key"], item) }
            return .reply(status: 200, headers: [:], body: "{}")
        }
        defer { server.stop() }
        let p = pair(port: server.port)
        await Push.perform(Push.replyAction, info: ["taskId": taskId, "askId": "ask-1", "chatAt": 5000], text: " Deploy tomorrow at 9 ", shownAt: Date(timeIntervalSince1970: 1000))

        let item = try XCTUnwrap(seen.value.item, "kept before it goes out: iOS may end the app meanwhile")
        XCTAssertEqual(item.text, "Deploy tomorrow at 9")
        XCTAssertEqual(item.askId, "ask-1", "it answers the card of the notification")
        XCTAssertEqual(item.sid, p.id, "it goes only to the server the notification came from")
        XCTAssertEqual(item.after, 5000, "the server's clock, from the push")
        XCTAssertEqual(item.key, seen.value.key, "a later try is the same send for the server")
        XCTAssertTrue(MessageOutbox.shared.items.filter { $0.taskId == taskId }.isEmpty)
    }

    /// A server not updated yet sends no `chatAt`: the time the notification came, as before.
    func testAPushWithoutTheChatsTimeUsesWhenItCame() async throws {
        let taskId = taskId
        let after = Locked<Double?>(nil)
        let server = try LocalHTTPStub { req in
            guard req.path == "/api/tasks/\(taskId)/reply" else { return .reply(status: 200, headers: [:], body: "{}") }
            let item = DispatchQueue.main.sync { MainActor.assumeIsolated { MessageOutbox.shared.items.first { $0.taskId == taskId } } }
            after.withLock { $0 = item?.after }
            return .reply(status: 200, headers: [:], body: "{}")
        }
        defer { server.stop() }
        _ = pair(port: server.port)
        await Push.perform(Push.replyAction, info: ["taskId": taskId], text: "ok", shownAt: Date(timeIntervalSince1970: 1000))

        XCTAssertEqual(after.value, 1_000_000)
    }

    func testRefusedReplyGoesIntoTheReplyBoxInFrontOfTheDraft() async throws {
        let server = try LocalHTTPStub { _ in .reply(status: 409, headers: [:], body: #"{"error":"The chat is archived."}"#) }
        defer { server.stop() }
        _ = pair(port: server.port)
        Drafts.set(taskId, "My draft")
        await Push.perform(Push.replyAction, info: ["taskId": taskId], text: "Deploy tomorrow at 9", shownAt: Date())

        XCTAssertEqual(Drafts.get(taskId), "Deploy tomorrow at 9\n\nMy draft")
        XCTAssertTrue(MessageOutbox.shared.items.filter { $0.taskId == taskId }.isEmpty)
    }

    func testReplyWithoutAnAnswerStaysNotSentAndGoesOutAgain() async throws {
        let box = MessageOutbox(file: file)
        await noAnswer(box, "Deploy")

        let kept = try XCTUnwrap(box.items.first, "the typed reply is lost")
        XCTAssertEqual(kept.text, "Deploy")
        XCTAssertEqual(kept.state, .failed)
        XCTAssertTrue(kept.auto)
        XCTAssertEqual(Drafts.get(taskId), "", "not in the reply box as well")
        XCTAssertEqual(MessageOutbox(file: file).items.map(\.text), ["Deploy"], "also after the app closed")
    }

    /// The same words sent before the notification came are another message.
    func testOnlyACopyNewerThanTheNotificationSettlesIt() async throws {
        let box = MessageOutbox(file: file)
        await noAnswer(box, "ok")

        box.settle(taskId: taskId, events: [ChatEvent(id: "old", at: 50, kind: "user", text: "ok", by: "person")])
        XCTAssertEqual(box.items.count, 1)
        box.settle(taskId: taskId, events: [ChatEvent(id: "new", at: 150, kind: "user", text: "ok", by: "person")])
        XCTAssertTrue(box.items.isEmpty)
    }

    private func noAnswer(_ box: MessageOutbox, _ text: String) async {
        do {
            try await box.deliver(taskId: taskId, text: text, askId: nil, after: 100, person: nil, sid: nil) { _ in throw APIError.offline("timeout") }
            XCTFail("the notification has to say it was not sent")
        } catch {}
    }
}
