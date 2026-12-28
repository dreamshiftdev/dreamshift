import XCTest
@testable import Dreamshift

/// The to-do list's due label and heading: every case of web/todos.cases.json (web/todos.test.ts and Android's
/// TodoRulesTest run the same).
final class TodoRulesTests: XCTestCase {
    struct File: Decodable { var cases: [Case] }
    struct Case: Decodable { var name: String; var now: String; var due: String?; var text: String?; var tone: String?; var bucket: String }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: TodoRulesTests.self).url(forResource: "todos.cases", withExtension: "json"))
        let file = try JSONDecoder().decode(File.self, from: Data(contentsOf: url))
        XCTAssertGreaterThan(file.cases.count, 10)
        for c in file.cases {
            let now = try XCTUnwrap(TodoRules.date(c.now), c.name)
            XCTAssertEqual(TodoRules.bucket(c.due, now: now), c.bucket, c.name)
            guard let due = c.due else { continue }
            let l = TodoRules.label(due, now: now)
            XCTAssertEqual(l.text, c.text, c.name)
            XCTAssertEqual(String(describing: l.tone), c.tone, c.name)
        }
    }
}
