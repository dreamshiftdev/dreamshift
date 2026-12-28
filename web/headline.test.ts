import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { noMarks, plainLines, plainText } from "./headline.ts";

const cases = JSON.parse(fs.readFileSync(new URL("./headline.cases.json", import.meta.url), "utf8")) as { noMarks: { name: string; text: string; want: string }[] };

test("noMarks: every case of headline.cases.json (the iPhone and Android run them too)", () => {
  for (const c of cases.noMarks) assert.equal(noMarks(c.text), c.want, c.name);
});

test("plainLines: each line with text, plain; empty lines and bare marks go", () => {
  assert.deepEqual(plainLines("## Ship **it**\n\n> in #4512\n#\n"), ["Ship it", "in #4512"]);
  assert.deepEqual(plainLines(""), []);
});

test("plainText: a table reads as its rows, without its head, rule and pipes", () => {
  const md = "**All done.** Checked.\n\n| | As of 2 pm |\n|---|:--|\n| Missing PDF | Fixed and **live** |\n| Rollout | Waits | `a \\| b` |\n\n- Next: release";
  assert.equal(plainText(md), "All done. Checked.\nMissing PDF: Fixed and live\nRollout: Waits, a | b\nNext: release");
  assert.equal(plainText("| Only | head |\n|---|---|"), "Only: head");
  assert.equal(plainText("Use a | b\n---\nor `x || y`"), "Use a | b\n---\nor x || y");
});
