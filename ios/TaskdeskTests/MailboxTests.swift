import XCTest
@testable import Taskdesk

final class MailboxTests: XCTestCase {
    func testReplyNamesTheNewestMessageFromSomeoneElse() {
        let ann = Mailbox.Message(id: "a", from: "Ann", at: 1, text: "Just between us?", fromMe: nil, reply: nil)
        let mine = Mailbox.Message(id: "m", from: "Me", at: 2, text: "Sure", fromMe: true, reply: nil)
        let sub = Mailbox.Message(id: "s", from: "Ann", at: 3, text: "in a thread", fromMe: nil, reply: "a")
        XCTAssertEqual(Mailbox.answered([ann, mine], slack: false), "a")
        XCTAssertEqual(Mailbox.answered([ann, mine, sub], slack: true), "a")
        XCTAssertEqual(Mailbox.answered([mine], slack: false), "m")
        XCTAssertEqual(Mailbox.answered([mine], slack: true), "m")
    }
}
