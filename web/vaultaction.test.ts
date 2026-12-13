import assert from "node:assert/strict";
import { test } from "node:test";
import { setVaultAction, takeVaultAction } from "./vaultaction.ts";

test("a vault action waits for the part that handles it (#2226)", () => {
  // ⌘K "Set up this computer" while the page is not mounted: the vaults list mounts first and must not eat it.
  setVaultAction("computer");
  assert.equal(takeVaultAction("new"), false);
  assert.equal(takeVaultAction("import"), false);
  assert.equal(takeVaultAction("computer"), true, "the devices part takes it once it mounts");
  assert.equal(takeVaultAction("computer"), false, "and only once");
  setVaultAction("new");
  assert.equal(takeVaultAction("new"), true);
  assert.equal(takeVaultAction("import"), false, "nothing left waiting");
});
