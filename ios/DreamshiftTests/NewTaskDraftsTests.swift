import XCTest
@testable import Dreamshift

/// New tasks that did not start wait in a list (NewTaskDrafts.swift, like web/newdraft.test.ts): a second failure never
/// replaces the first, and each empty New task takes one back, the project's own first.
final class NewTaskDraftsTests: XCTestCase {
    func testFailedStartsWaitAndComeBackOneByOne() {
        var list = [WaitingDraft(text: "Check the totals", id: "a1", projectId: "reports", error: "Offline"),
                    WaitingDraft(text: "Write the release notes", id: "b2", projectId: nil, error: "Offline")]
        XCTAssertEqual(WaitingDraft.take(&list, project: "docs"), nil)
        XCTAssertEqual(WaitingDraft.take(&list, project: nil)?.id, "a1")
        XCTAssertEqual(list.map(\.id), ["b2"])
        XCTAssertEqual(WaitingDraft.take(&list, project: nil)?.text, "Write the release notes")
        XCTAssertTrue(list.isEmpty)
    }

    /// New task closed without Start puts the draft it took back (#3123): the same text keeps its id, changed text
    /// gets a new one, a cleared box drops it. The folder and place picked now go with it (web/newdraft.ts).
    func testCancelledNewTaskPutsTheDraftBack() {
        let w = WaitingDraft(text: "Check the totals", id: "a1", projectId: "reports", error: "Offline", folder: "~/books", place: "build-box")
        XCTAssertEqual(w.back(text: "Check the totals\n", folder: "~/books", place: "build-box", newId: "n1"), w)
        XCTAssertEqual(w.back(text: "Check the totals twice", folder: "auto", place: "mac", newId: "n1"),
                       WaitingDraft(text: "Check the totals twice", id: "n1", projectId: "reports", error: "Offline", folder: "auto", place: "mac"))
        XCTAssertNil(w.back(text: "  ", folder: nil, place: nil, newId: "n1"))
    }

    /// Undo of a new chat gives its words and files back (Store.undoNewChat keeps the message as it was sent): New
    /// task puts the files back into its attachments, and closing it without Start keeps them with the words.
    @MainActor func testUndoneNewChatGivesItsFilesBackAndKeepsThemOnClose() throws {
        let sent = "Plan the trip\n\n\(Attachments.marker)\n- /u/map.png (image #1)\n- /u/notes.txt"
        let w = WaitingDraft(text: sent, id: "a1", projectId: nil)
        let files = AttachmentDraft()
        XCTAssertEqual(w.open(into: files, api: nil), "Plan the trip")
        XCTAssertEqual(files.ready.compactMap(\.path), ["/u/map.png", "/u/notes.txt"])
        let again = try XCTUnwrap(w.back(words: "Plan the trip", files: files, folder: nil, place: nil, newId: "n1"))
        let next = AttachmentDraft()
        XCTAssertEqual(again.open(into: next, api: nil), "Plan the trip")
        XCTAssertEqual(next.ready.compactMap(\.path), ["/u/map.png", "/u/notes.txt"])
    }

    /// Where a New chat runs: every case of web/draftplace.cases.json (web/newdraft.test.ts and Android run them too).
    func testDraftPlaceCases() throws {
        struct P: Decodable { var id: String; var `default`: Bool? }
        struct C: Decodable {
            var name: String, picked: String?, last: String?, want: String?
            /// nil: the key is absent (the file's list); .some(nil): null (not loaded).
            var places: [P]??
            enum K: String, CodingKey { case name, picked, last, places, want }
            init(from d: Decoder) throws {
                let c = try d.container(keyedBy: K.self)
                name = try c.decode(String.self, forKey: .name)
                picked = try c.decodeIfPresent(String.self, forKey: .picked)
                last = try c.decodeIfPresent(String.self, forKey: .last)
                want = try c.decodeIfPresent(String.self, forKey: .want)
                places = c.contains(.places) ? .some(try c.decodeIfPresent([P].self, forKey: .places)) : nil
            }
        }
        struct B: Decodable { var name: String; var picked: String?; var last: String; var opened: String; var later: String; var want: String }
        struct U: Decodable { var name: String; var started: String?; var incognito: Bool; var want: String?; var later: String; var opens: String }
        struct F: Decodable { var places: [P]; var cases: [C]; var back: [B]; var undo: [U] }
        let url = try XCTUnwrap(Bundle(for: NewTaskDraftsTests.self).url(forResource: "draftplace.cases", withExtension: "json"))
        let f = try JSONDecoder().decode(F.self, from: Data(contentsOf: url))
        XCTAssertGreaterThan(f.cases.count, 5)
        for c in f.cases {
            // Absent: the file's list; null: not loaded (the phone's empty list).
            let list = (c.places ?? f.places) ?? []
            XCTAssertEqual(DraftPlace.pick(c.picked, last: c.last, places: list.map { ($0.id, $0.default == true) }), c.want, c.name)
        }
        // Back keeps only the pick (NewTaskView's pickedPlace): the reopened draft follows the rule.
        let all = f.places.map { ($0.id, $0.default == true) }
        for b in f.back {
            XCTAssertEqual(DraftPlace.pick(b.picked, last: b.last, places: all), b.opened, b.name)
            XCTAssertEqual(DraftPlace.pick(b.picked, last: b.later, places: all), b.want, b.name)
        }
        // Undo gives the draft back with the place it started on (NewTaskView's create): it opens there again.
        XCTAssertFalse(f.undo.isEmpty)
        for u in f.undo {
            let kept = DraftPlace.undo(u.started ?? "", incognito: u.incognito)
            XCTAssertEqual(kept, u.want, u.name)
            XCTAssertEqual(DraftPlace.pick(kept, last: u.later, places: all), u.opens, u.name)
        }
    }
}
