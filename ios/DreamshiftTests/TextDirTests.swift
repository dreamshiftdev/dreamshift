import XCTest
import SwiftUI
@testable import Dreamshift

final class TextDirTests: XCTestCase {
    func testTheFirstLetterDecides() {
        XCTAssertEqual(TextDir.of("هل يمكنك مراجعة الملف؟"), .rightToLeft)
        XCTAssertEqual(TextDir.of("שלום, מה שלומך"), .rightToLeft)
        XCTAssertEqual(TextDir.of("سلام دنیا"), .rightToLeft)
        XCTAssertEqual(TextDir.of("کیا حال ہے"), .rightToLeft)
        XCTAssertEqual(TextDir.of("Hello there"), .leftToRight)
    }

    func testALetterAfterDigitsOrPunctuationStillDecides() {
        XCTAssertEqual(TextDir.of("2027: هل هذا صحيح؟"), .rightToLeft)
        XCTAssertEqual(TextDir.of("1. First step"), .leftToRight)
    }

    func testDigitsAndPunctuationAloneDecideNothing() {
        XCTAssertNil(TextDir.of("123 456"))
        XCTAssertNil(TextDir.of("١٢٣"))
        XCTAssertNil(TextDir.of("؟! ..."))
        XCTAssertNil(TextDir.of(""))
    }

    func testCodeDoesNotDecideABlocksDirection() {
        XCTAssertEqual(TextDir.ofMarkdown("`web/App.tsx` زر الحفظ لا يعمل"), .rightToLeft)
        XCTAssertEqual(TextDir.ofMarkdown("Run `pnpm test` first."), .leftToRight)
    }
}
