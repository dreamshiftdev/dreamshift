import XCTest
@testable import Dreamshift

/// Where a page of a task's files may go (PageNav.swift): every case of web/pagenav.cases.json, the same cases
/// electron/pagenav.test.cjs and the Android app's PageNavTest run.
final class PageNavTests: XCTestCase {
    struct Cases: Decodable {
        var cases: [Case]
        struct Case: Decodable { var name: String; var page: String; var to: String; var click: Bool; var expect: String }
    }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: PageNavTests.self).url(forResource: "pagenav.cases", withExtension: "json"))
        let list = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).cases
        XCTAssertGreaterThan(list.count, 10)
        for c in list {
            let got = PageNav.decide(page: URL(string: c.page), to: URL(string: c.to), click: c.click)
            XCTAssertEqual(got.rawValue, c.expect, c.name)
        }
    }

    /// Dot segments resolve as a browser resolves them, also written percent-encoded.
    func testDotSegments() {
        let p = URL(string: "http://127.0.0.1:5271/local-browser/AbCdEfGhIjKlMnOpQrStUv/d/index.html")
        let next = URL(string: "http://127.0.0.1:5271/local-browser/AbCdEfGhIjKlMnOpQrStUv/d/../e/./f.html")
        let out = URL(string: "http://127.0.0.1:5271/local-browser/AbCdEfGhIjKlMnOpQrStUv/%2e%2E/ZyXwVuTsRqPoNmLkJiHgFe/a.html")
        XCTAssertEqual(PageNav.decide(page: p, to: next, click: false), .stay)
        XCTAssertEqual(PageNav.decide(page: p, to: out, click: false), .block)
        XCTAssertEqual(PageNav.path(of: URL(string: "http://h/a/b/..")!), "/a/")
        XCTAssertEqual(PageNav.path(of: URL(string: "http://h")!), "/")
    }
}
