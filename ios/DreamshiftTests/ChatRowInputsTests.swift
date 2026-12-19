import XCTest
@testable import Dreamshift

/// Verifies `ChatRowInputs.make` normalization: state flips unrelated to a row (e.g. `busy`, `activeFindId`,
/// `isWorking` on an earlier row, or another row's `unfolded` key) leave that row's `ChatRowInputs` equal so
/// virtualized cells do not reconfigure unnecessarily.
final class ChatRowInputsTests: XCTestCase {
    private func makeContext(
        lastRowId: String? = nil,
        activeFindId: String? = nil,
        isWorking: Bool = false,
        busy: Bool = false,
        unfolded: Set<String> = []
    ) -> ChatRowContext {
        ChatRowContext(
            taskId: "t1",
            lastRowId: lastRowId,
            activeFindId: activeFindId,
            isWorking: isWorking,
            developer: false,
            offline: false,
            archived: false,
            multiplayer: false,
            mePerson: nil,
            teammateName: nil,
            liveQueue: true,
            busy: busy,
            hasSchedule: false,
            canRunHere: false,
            unfolded: unfolded,
            sendingNow: [],
            editingQueued: [],
            voiceBusy: [],
            activeNoticeIds: [],
            speakingId: nil,
            pendingReacts: [:],
            loadedFolds: [:],
            loadingFolds: [],
            derived: ChatDerived(),
            canFork: { _ in false },
            canRewind: { _ in false },
            jobName: { _ in nil }
        )
    }

    func testBusyFlipDoesNotTouchNonQueuedRows() {
        let plain = ChatRow.event(ChatEvent(id: "u1", at: 1, kind: "user", text: "Hello"))
        var q = ChatEvent(id: "u2", at: 2, kind: "user", text: "Queued")
        q.queued = true
        let queued = ChatRow.event(q)

        let idle = makeContext(busy: false)
        let working = makeContext(busy: true)

        XCTAssertEqual(ChatRowInputs.make(for: plain, in: idle), ChatRowInputs.make(for: plain, in: working))
        XCTAssertNotEqual(ChatRowInputs.make(for: queued, in: idle), ChatRowInputs.make(for: queued, in: working))
    }

    func testWorkingFlipTouchesOnlyLastToolsRow() {
        let t1 = ChatRow.tools([ChatEvent(id: "s1", at: 1, kind: "tool")])
        let t2 = ChatRow.tools([ChatEvent(id: "s2", at: 2, kind: "tool")])

        let idle = makeContext(lastRowId: t2.id, isWorking: false)
        let working = makeContext(lastRowId: t2.id, isWorking: true)

        XCTAssertEqual(ChatRowInputs.make(for: t1, in: idle), ChatRowInputs.make(for: t1, in: working))
        XCTAssertFalse(ChatRowInputs.make(for: t1, in: working).liveTools)
        XCTAssertTrue(ChatRowInputs.make(for: t2, in: working).liveTools)
        XCTAssertNotEqual(ChatRowInputs.make(for: t2, in: idle), ChatRowInputs.make(for: t2, in: working))
    }

    func testFindAndLiftedStateKeysIsolateToTargetRow() {
        let n1 = ChatRow.event(ChatEvent(id: "n1", at: 1, kind: "error", text: "Boom"))
        let n2 = ChatRow.event(ChatEvent(id: "n2", at: 2, kind: "error", text: "Other"))
        let c1 = ChatRow.event(ChatEvent(id: "c1", at: 3, kind: "compact"))
        let tools = ChatRow.tools([ChatEvent(id: "s1", at: 4, kind: "tool"), ChatEvent(id: "s2", at: 5, kind: "tool")])

        let base = makeContext()
        let toggled = makeContext(
            activeFindId: "n1",
            unfolded: [
                ChatRowStateKey.note("n1"),
                ChatRowStateKey.acted("n1"),
                ChatRowStateKey.compact("c1"),
                ChatRowStateKey.tools(tools.id),
                ChatRowStateKey.step("s2")
            ]
        )

        // n2 is completely unaffected.
        XCTAssertEqual(ChatRowInputs.make(for: n2, in: base), ChatRowInputs.make(for: n2, in: toggled))

        // n1, c1 and tools reflect their exact lifted state.
        let n1In = ChatRowInputs.make(for: n1, in: toggled)
        XCTAssertTrue(n1In.findHit)
        XCTAssertTrue(n1In.open)
        XCTAssertTrue(n1In.acted)

        XCTAssertTrue(ChatRowInputs.make(for: c1, in: toggled).open)

        let toolsIn = ChatRowInputs.make(for: tools, in: toggled)
        XCTAssertTrue(toolsIn.open)
        XCTAssertEqual(toolsIn.openSteps, ["s2"])
    }
}
