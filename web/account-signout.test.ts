import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("desktop account sign out removes only a removable current server", () => {
  const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
  assert.match(app, /signOutServer = servers\.desktop && servers\.current && servers\.canRemove\(servers\.current\) \? servers\.current : null/);
  assert.match(app, /signOut: \(\) => \{\s*if \(signOutServer\) servers\.remove\(signOutServer\);\s*\}/);
  assert.match(app, /onSignOut=\{signOutServer \? chromeOn\.signOut : undefined\}/);
});
