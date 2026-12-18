import XCTest
@testable import Dreamshift

/// The push stream's parser (LiveStream.swift, server/mobilestream.ts): the events the server sends, line by line.
final class LiveStreamTests: XCTestCase {
    private func feed(_ text: String) -> [SSEParser.Event] {
        var p = SSEParser()
        return text.components(separatedBy: "\n").compactMap { p.line($0) }
    }

    func testHelloTasksAndTask() {
        let got = feed("retry: 2000\nevent: hello\ndata: {\"hb\":20000}\n\nevent: tasks\ndata: {}\n\nevent: task\ndata: {\"id\":\"0a1b2c3d\"}\n\n")
        XCTAssertEqual(got.map(\.event), ["hello", "tasks", "task"])
        XCTAssertEqual(SSEParser.taskId(got[2].data), "0a1b2c3d")
    }

    func testHeartbeatCommentsGiveNothing() {
        XCTAssertEqual(feed(": hb\n\n: hb\n\n"), [])
    }

    func testCarriageReturnsAndDataWithoutSpace() {
        XCTAssertEqual(feed("event: task\r\ndata:{\"id\":\"x\"}\r\n\r\n"), [SSEParser.Event(event: "task", data: "{\"id\":\"x\"}")])
    }

    func testDataWithoutEventIsAMessage() {
        XCTAssertEqual(feed("data: a\ndata: b\n\n"), [SSEParser.Event(event: "message", data: "a\nb")])
    }

    func testTaskIdOfBadDataIsNil() {
        XCTAssertNil(SSEParser.taskId("nope"))
        XCTAssertNil(SSEParser.taskId("{\"v\":1}"))
    }

    func testHeartbeatFromHello() {
        XCTAssertEqual(SSEParser.heartbeat("{\"hb\":20000}"), 20)
        XCTAssertNil(SSEParser.heartbeat("{}"))
        XCTAssertNil(SSEParser.heartbeat("{\"hb\":0}"))
    }

    func testIdleWaitIsTwoAndAHalfHeartbeatsAtLeast45s() {
        XCTAssertEqual(LiveStream.idleWait(heartbeat: 20), 50)
        XCTAssertEqual(LiveStream.idleWait(heartbeat: 5), 45)
    }

    func testReplacedIsAnEvent() {
        XCTAssertEqual(feed("event: replaced\ndata: {}\n\n").map(\.event), ["replaced"])
    }

    func testBackoffEndsAtTenSeconds() {
        XCTAssertEqual(LiveStream.backoff, [1, 2, 5, 10])
    }

    // The reader parses off the main actor and hands each event over once, read.
    func testEventsAreReadBeforeTheyReachTheMainActor() {
        let got = feed("event: hello\ndata: {\"hb\":20000}\n\nevent: task\ndata: {\"id\":\"t1\"}\n\nevent: delta\ndata: {\"id\":\"t1\",\"at\":0,\"text\":\"Hi\"}\n\nevent: delta-end\ndata: {\"id\":\"t1\"}\n\nevent: replaced\ndata: {}\n\nevent: tasks\ndata: {}\n\nevent: future\ndata: {}\n\n")
        XCTAssertEqual(got.compactMap(StreamEvent.parse), [
            .hello(heartbeat: 20), .task("t1"), .delta(id: "t1", at: 0, text: "Hi"), .deltaEnd("t1"), .replaced, .tasks,
        ], "an unknown kind and unreadable data give nothing")
        XCTAssertNil(StreamEvent.parse(SSEParser.Event(event: "task", data: "nope")))
    }

    /// Applying what the queue lets out, in order, gives the same text as applying every piece.
    private func merged(_ pieces: [(String, Int, String)], queued: Bool) -> [String: String] {
        var texts: [String: DeltaMerge] = [:]
        func apply(_ id: String, _ at: Int, _ text: String) { texts[id, default: DeltaMerge()].apply(at: at, piece: text) }
        if queued {
            var q = DeltaQueue()
            for (id, at, text) in pieces { for p in q.add(id, at: at, text: text) { apply(p.id, p.at, p.text) } }
            for p in q.take() { apply(p.id, p.at, p.text) }
            XCTAssertEqual(q.waiting, [])
        } else {
            for (id, at, text) in pieces { apply(id, at, text) }
        }
        return texts.mapValues(\.text)
    }

    func testQueuedPiecesJoinAndGiveTheSameText() {
        var q = DeltaQueue()
        XCTAssertEqual(q.add("t", at: 0, text: "Hel"), [])
        XCTAssertEqual(q.add("t", at: 3, text: "lo \u{1F600}"), [])
        XCTAssertEqual(q.add("t", at: 7, text: "!"), [], "UTF-16 offsets: the emoji is two units")
        XCTAssertEqual(q.take(), [DeltaQueue.Piece(id: "t", at: 0, text: "Hello \u{1F600}!", units: 9)])

        let cases: [[(String, Int, String)]] = [
            [("t", 0, "a"), ("t", 1, "b"), ("t", 2, "c")],
            [("t", 0, "old"), ("t", 3, " text"), ("t", 0, "new"), ("t", 3, "er")],
            [("t", 0, "abc"), ("t", 9, "missed"), ("t", 3, "d")],
            [("a", 0, "one"), ("b", 0, "two"), ("a", 3, "!"), ("b", 3, "?")],
            [("t", 5, "late"), ("t", 0, "start")],
        ]
        for c in cases { XCTAssertEqual(merged(c, queued: true), merged(c, queued: false), "\(c)") }
    }

    func testAPieceThatCannotJoinSendsTheWaitingOneFirst() {
        var q = DeltaQueue()
        _ = q.add("t", at: 0, text: "abc")
        XCTAssertEqual(q.add("t", at: 9, text: "x"), [DeltaQueue.Piece(id: "t", at: 0, text: "abc", units: 3)])
        XCTAssertEqual(q.take(), [DeltaQueue.Piece(id: "t", at: 9, text: "x", units: 1)])
    }
}
