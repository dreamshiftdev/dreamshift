// The Inbox's snippet cut (web/inboxsearch.ts): a window edge never splits an emoji.
import { test } from "node:test";
import assert from "node:assert/strict";
import { snippetOf } from "./inboxsearch.ts";
import type { InboxThread } from "./inbox-rules.ts";

const lone = (s: string) => {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      if (!(s.charCodeAt(i + 1) >= 0xdc00 && s.charCodeAt(i + 1) <= 0xdfff)) return true;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) return true;
  }
  return false;
};
const thread = (text: string): Pick<InboxThread, "messages"> => ({ messages: [{ id: "1", from: "J", at: 1, text }] });

test("snippetOf: a window edge never splits an emoji (#8538)", () => {
  const lead = snippetOf(thread("😀".repeat(100) + " invoice is attached"), ["invoice"])!;
  assert.match(lead, /invoice is attached$/);
  assert.equal(lone(lead), false, JSON.stringify(lead));
  const tail = snippetOf(thread("invoice " + "a".repeat(151) + "😀tail"), ["invoice"])!;
  assert.match(tail, /^invoice /);
  assert.equal(lone(tail), false, JSON.stringify(tail));
});
