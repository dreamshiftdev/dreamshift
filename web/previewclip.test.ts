import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { clip } from "../shared/text/clip.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("Browser and Artifact preview cuts use clip at their limits", () => {
  const browser = read("web/Browser.tsx");
  assert.ok(browser.includes('import { clip, clipEnd } from "../shared/text/clip.ts";'));
  assert.ok(browser.includes('`   Text: "${clip(n.info.text, 200)}"`'));
  assert.ok(browser.includes('`   HTML: \\`${clip(n.info.html.replace(/\\s+/g, \' \'), 400)}\\``'));
  assert.ok(browser.includes("{picked.info.text && <span>{clip(picked.info.text, 80)}</span>}"));
  assert.equal(browser.includes("n.info.text.slice(0, 200)"), false);
  assert.equal(browser.includes("n.info.html.replace(/\\s+/g, ' ').slice(0, 400)"), false);
  assert.equal(browser.includes("picked.info.text.slice(0, 80)"), false);

  const artifact = read("web/Artifact.tsx");
  assert.ok(artifact.includes('import { clip } from "../shared/text/clip.ts";'));
  assert.ok(artifact.includes("if (t) setTitle(clip(t, 200));"));
  assert.equal(artifact.includes("setTitle(t.slice(0, 200))"), false);
});

test("preview clip limits never cut through an emoji", () => {
  for (const limit of [80, 200, 400]) {
    const input = "a".repeat(limit - 1) + "😀b";
    assert.equal(clip(input, limit), "a".repeat(limit - 1));
  }
});

test("preview clip limits keep a family emoji whole", () => {
  const family = "👨‍👩‍👧‍👦";
  for (const limit of [80, 200, 400]) {
    const input = "a".repeat(limit - 1) + family;
    assert.equal(clip(input, limit), "a".repeat(limit - 1));
  }
});
