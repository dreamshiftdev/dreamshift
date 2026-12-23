import XCTest
@testable import Dreamshift

/// The archived chats an earlier Bot handover left behind (BotArchives.swift): what each side can do and reads.
final class BotArchivesTests: XCTestCase {
    private func offer(_ state: String, count: Int = 18) throws -> BotArchiveOffer {
        let row: [String: Any] = ["token": "t", "bot": "b", "name": "🔭 Scout", "other": "bob", "count": count, "state": state]
        return try JSONDecoder().decode(BotArchiveOffer.self, from: JSONSerialization.data(withJSONObject: row))
    }

    func testEachSideHasItsOwnButtons() throws {
        XCTAssertEqual(try offer("available").actions, ["offer"])
        XCTAssertEqual(try offer("sent").actions, ["cancel"])
        XCTAssertEqual(try offer("incoming").actions, ["accept", "decline"])
        XCTAssertEqual(try offer("later").actions, [])
        XCTAssertEqual(try offer("incoming", count: 1).label("accept"), tr("Take it over"))
        XCTAssertEqual(try offer("incoming").label("accept"), tr("Take them"))
    }

    func testTheTextNamesPersonBotAndCount() throws {
        for state in ["available", "sent", "incoming"] {
            for count in [1, 18] {
                let text = try offer(state, count: count).text(person: "Bob")
                XCTAssertTrue(text.contains("Bob") && text.contains("🔭 Scout") && text.contains("\(count)"), text)
                XCTAssertFalse(text.contains("{"), text)
            }
        }
    }
}
