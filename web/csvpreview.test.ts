import { test } from "node:test";
import assert from "node:assert/strict";
import { csvPreview } from "./csvpreview.ts";

test("a late CSV preview cannot replace the next file's rows", async () => {
  const rows = { columns: { title: "Title" }, rows: 1, open: 1, updates: 0, groups: [], sample: [] };
  const shown: string[] = [];
  const show = ({ text }: { text: string }) => shown.push(text);
  let picked = "A";
  const slowPreview = async () => {
    picked = "B";
    await csvPreview(new File(["Title\nB"], "B.csv"), async () => rows, () => picked === "B", show);
    return rows;
  };
  await csvPreview(new File(["Title\nA"], "A.csv"), slowPreview, () => picked === "A", show);
  assert.deepEqual(shown, ["Title\nB"]);
});
