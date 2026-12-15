import assert from "node:assert/strict";
import { test } from "node:test";
import { browseRows, childFolders, homeRel, joinDir, parentDir } from "./folderbrowse.ts";

test("childFolders keeps only the first level, sorted and without repeats", () => {
  assert.deepEqual(childFolders(["web", "server", "web/ui", "docs", "server/routes", "Docs2"]), ["docs", "Docs2", "server", "web"]);
  assert.deepEqual(childFolders(["a\\b", "a", "c"]), ["a", "c"]);
  assert.deepEqual(childFolders([]), []);
});

test("joinDir adds one separator, also after a trailing one and on Windows", () => {
  assert.equal(joinDir("/home/ana", "code"), "/home/ana/code");
  assert.equal(joinDir("/home/ana/", "code"), "/home/ana/code");
  assert.equal(joinDir("/", "tmp"), "/tmp");
  assert.equal(joinDir("C:\\Users\\ana", "code"), "C:\\Users\\ana\\code");
});

test("parentDir goes up but never above home", () => {
  assert.equal(parentDir("/home/ana/code/app", "/home/ana"), "/home/ana/code");
  assert.equal(parentDir("/home/ana/code", "/home/ana"), "/home/ana");
  assert.equal(parentDir("/home/ana/code/", "/home/ana/"), "/home/ana");
  assert.equal(parentDir("/home/ana", "/home/ana"), null);
  assert.equal(parentDir("/home/anabel/x", "/home/ana"), null);
  assert.equal(parentDir("/etc", "/home/ana"), null);
  assert.equal(parentDir("C:\\Users\\ana\\code", "C:\\Users\\ana"), "C:\\Users\\ana");
});

test("browseRows: use and up first, then the children", () => {
  assert.deepEqual(browseRows("/home/ana/code", "/home/ana", ["app", "site"], ""), [
    { kind: "use", path: "/home/ana/code" },
    { kind: "up", path: "/home/ana" },
    { kind: "dir", path: "/home/ana/code/app", name: "app" },
    { kind: "dir", path: "/home/ana/code/site", name: "site" },
  ]);
  // at home there is nothing above
  assert.deepEqual(
    browseRows("/home/ana", "/home/ana", ["code"], "").map((r) => r.kind),
    ["use", "dir"],
  );
});

test("browseRows filters children by name and puts the first match on top", () => {
  assert.deepEqual(browseRows("/home/ana", "/home/ana", ["Code", "Desktop", "music"], "  co "), [{ kind: "dir", path: "/home/ana/Code", name: "Code" }]);
  assert.deepEqual(browseRows("/home/ana", "/home/ana", ["Code"], "zzz"), []);
});

test("homeRel shows home as ~", () => {
  assert.equal(homeRel("/home/ana", "/home/ana"), "~");
  assert.equal(homeRel("/home/ana/code/app", "/home/ana"), "~/code/app");
  assert.equal(homeRel("/home/anabel", "/home/ana"), "/home/anabel");
  assert.equal(homeRel("C:\\Users\\ana\\code", "C:\\Users\\ana"), "~\\code");
});
