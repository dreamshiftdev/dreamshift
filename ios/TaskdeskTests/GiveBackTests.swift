import XCTest
@testable import Taskdesk

/// Text Stop took out of the chat goes back to the reply box: every case of web/giveback.cases.json, the same cases
/// web/giveback.test.ts and Android's GiveBackTest run.
final class GiveBackTests: XCTestCase {
    struct Cases: Decodable { var asks: [Ask]; var join: [Join] }
    struct Ask: Decodable { var name: String; var backFor: [String]; var me: String?; var want: Bool }
    struct Join: Decodable { var name: String; var texts: [String]; var draft: String; var want: String }

    private func cases() throws -> Cases {
        let url = try XCTUnwrap(Bundle(for: GiveBackTests.self).url(forResource: "giveback.cases", withExtension: "json"))
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
    }

    func testAsks() throws {
        let asks = try cases().asks
        XCTAssertFalse(asks.isEmpty)
        for c in asks { XCTAssertEqual(GiveBack.asks(c.backFor, me: c.me), c.want, c.name) }
    }

    func testJoin() throws {
        let join = try cases().join
        XCTAssertFalse(join.isEmpty)
        for c in join { XCTAssertEqual(GiveBack.join(c.texts, draft: c.draft), c.want, c.name) }
    }
}
