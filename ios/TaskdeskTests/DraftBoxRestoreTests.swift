import XCTest
@testable import Taskdesk

final class DraftBoxRestoreTests: XCTestCase {
    @MainActor
    func testRestoredTextSurvivesTypingInTheReopenedChat() {
        let taskId = UUID().uuidString
        let otherId = UUID().uuidString
        defer { Drafts.set(taskId, ""); Drafts.set(otherId, "") }

        let previous = DraftBox(taskId: taskId)
        previous.live = false
        let reopened = DraftBox(taskId: taskId)
        let unrelated = DraftBox(taskId: otherId)
        reopened.text = "New draft"

        Drafts.restore(taskId, "Unsent reply")
        XCTAssertEqual(reopened.text, "Unsent reply\n\nNew draft")
        XCTAssertEqual(previous.text, "")
        XCTAssertEqual(unrelated.text, "")

        reopened.text += "!"
        XCTAssertEqual(Drafts.get(taskId), "Unsent reply\n\nNew draft!")
        Drafts.restore(taskId, "Unsent reply")
        XCTAssertEqual(reopened.text, "Unsent reply\n\nNew draft!")

        previous.live = true
        XCTAssertEqual(previous.text, reopened.text)
    }
}
