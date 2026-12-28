import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("Scheduled: the Next column wraps its time instead of cutting it off (#8481)", () => {
  const css = readFileSync(new URL("./css/scheduled.css", import.meta.url), "utf8");
  assert.match(css, /\.sch-next\s*\{[^}]*\bwhite-space:\s*normal;[^}]*\boverflow:\s*visible;[^}]*\btext-wrap:\s*balance;/);
});
