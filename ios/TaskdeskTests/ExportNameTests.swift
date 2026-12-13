import XCTest
@testable import Taskdesk

/// The exported chat's file name: every case of web/exportname.cases.json, the same cases web/exportmd.test.ts and the
/// Android app's ExportNameTest run.
final class ExportNameTests: XCTestCase {
    struct Case: Decodable { var title: String; var name: String }
    struct Cases: Decodable { var cases: [Case] }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: ExportNameTests.self).url(forResource: "exportname.cases", withExtension: "json"))
        let list = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).cases
        XCTAssertGreaterThan(list.count, 10)
        for c in list {
            XCTAssertEqual(ExportedFile.name(c.title), c.name, c.title)
        }
    }
}
