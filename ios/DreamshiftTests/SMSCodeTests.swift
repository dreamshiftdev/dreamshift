import XCTest
@testable import Dreamshift

/// The code inside an SMS (SMSCodes.swift, with the app's web/sms.words.json): every case of web/sms.cases.json's
/// `cases`, which Android's SmsCodeTest runs too.
final class SMSCodeTests: XCTestCase {
    struct File: Decodable {
        var cases: [Case]
        struct Case: Decodable { var text: String; var want: String? }
    }

    func testCodes() throws {
        let url = try XCTUnwrap(Bundle(for: SMSCodeTests.self).url(forResource: "sms.cases", withExtension: "json"))
        let file = try JSONDecoder().decode(File.self, from: Data(contentsOf: url))
        XCTAssertGreaterThan(file.cases.count, 10)
        for c in file.cases { XCTAssertEqual(SMSCode.extract(c.text), c.want, c.text) }
    }

    func testInboxKeepsTenMinutes() {
        let old = KeptCode(code: "111111", sender: "TK", at: Date().addingTimeInterval(-11 * 60))
        XCTAssertFalse(Date().timeIntervalSince(old.at) < SMSInbox.keep)
    }
}
