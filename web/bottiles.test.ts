// Bot stat tiles fold by the chat column's own width (the sidebar and the side panel take their share), not by a
// viewport media query: with both open the chat was 321 px wide while the window was wider than 900 px, and the four
// tiles squeezed into 56 px columns with labels and the gear overlapping.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("Bot stat tiles use a container query on the chat column, with the gear out of the tile tracks", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  const parts = readFileSync(new URL("./css/bots-parts.css", import.meta.url), "utf8");
  const base = css.split("\n").find((l) => l.startsWith(".bot-tiles {"));
  assert.ok(base, "the base .bot-tiles rule");
  assert.match(base, /grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/);
  assert.doesNotMatch(base, /repeat\(4, minmax\(0, 1fr\)\) auto/);
  assert.doesNotMatch(css, /@media \(max-width: 900px\) \{ \.bot-tiles/);
  const gear = css.split("\n").find((l) => l.startsWith(".bot-tiles-gear {"));
  assert.match(gear ?? "", /position: absolute;/);
  assert.match(gear ?? "", /right: 16px;/);
  assert.match(parts, /\.bot-tiles-wrap \{ container-type: inline-size; container-name: bottiles; \}/);
  assert.match(parts, /@container bottiles \(max-width: 900px\) \{ \.bot-tiles \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \} \}/);
  assert.match(parts, /@container bottiles \(max-width: 480px\) \{ \.bot-tiles \{ grid-template-columns: minmax\(0, 1fr\); \} \}/);
});
