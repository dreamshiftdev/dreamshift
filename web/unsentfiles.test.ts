// A reply sent while its files still upload shows only its typed text at first, and keeps its place in the order also
// when it has no text. Runs the real hook in React, without a browser: the component draws nothing, so React only needs
// an element to hang on.
import assert from "node:assert/strict";
import { test } from "node:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ATTACHED, fileLine } from "./imagerefs.ts";
import { useOptimisticEvents } from "./optimistic.ts";
import { splitForRestore } from "./restore.ts";
import { deferSend } from "./sendorder.ts";
import { until } from "../server/testuntil.ts";

async function mountChat() {
  const el = { nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", addEventListener() {}, removeEventListener() {}, appendChild() {}, removeChild() {}, textContent: "" };
  const doc = { nodeType: 9, addEventListener() {}, removeEventListener() {}, defaultView: globalThis, activeElement: null };
  Object.assign(el, { ownerDocument: doc });
  Object.assign(globalThis, { window: globalThis, document: doc, HTMLIFrameElement: class {}, IS_REACT_ACT_ENVIRONMENT: true, addEventListener() {}, removeEventListener() {} });

  let chat!: ReturnType<typeof useOptimisticEvents>;
  const root = createRoot(el as unknown as Element);
  await act(async () => root.render(createElement(() => ((chat = useOptimisticEvents([])), null))));
  return { chat, unmount: () => act(async () => root.unmount()) };
}

test("Edit on a Not sent reply gives back the files that were still uploading at Send", async () => {
  const { chat, unmount } = await mountChat();
  const full = `Review this\n\n${ATTACHED}\n${fileLine("/up/ready.txt")}\n${fileLine("/up/late.png", 1)}`;
  let uploaded!: (text: string) => void;
  const uploads = new Promise<string>((r) => (uploaded = r));
  let sent!: Promise<unknown>;
  await act(async () => {
    sent = chat.send("t1", "Review this", "continue", undefined, async () => {
      await uploads;
      throw new TypeError("Failed to fetch");
    }, undefined, () => uploads);
    sent.catch(() => {});
  });
  await act(async () => {
    uploaded(full);
    await assert.rejects(sent);
  });

  let text: string | null = null;
  await act(async () => void (text = chat.discard("t1", "local-1")));
  await unmount();
  const back = splitForRestore(text!);
  assert.equal(back.body, "Review this");
  assert.deepEqual(back.files, [{ path: "/up/late.png", image: true }, { path: "/up/ready.txt", image: false }]);
});

test("a text sent after files that still upload does not overtake them, also when they have no text", async () => {
  const { chat, unmount } = await mountChat();

  const list = `${ATTACHED}\n${fileLine("/up/report.csv")}`;
  let uploaded!: (text: string) => void;
  const uploads = new Promise<string>((r) => (uploaded = r));
  const files = { uploading: true, compose: (typed: string) => typed, settled: () => () => uploads, clear() {} };
  const got: string[] = [];
  const send = (text: string, full?: () => Promise<string>) =>
    void chat.send("t1", text, "continue", undefined, async (_key, sent) => void got.push(sent), undefined, full);

  await act(async () => {
    deferSend(files, "", send);
    send("Read the file");
  });
  await act(async () => {
    uploaded(list);
    await until("both messages sent", () => got.length === 2);
  });
  await unmount();
  assert.deepEqual(got, [list, "Read the file"]);
});
