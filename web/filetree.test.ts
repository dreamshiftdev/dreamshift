import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_FILES, chatPath, closeFile, filterPaths, foldersTo, groupHits, markOf, marksFrom, openFile, readOpen, readQuery } from "./filetree.ts";

test("readQuery: names by words, ? for text, empty for nothing", () => {
  assert.deepEqual(readQuery("  "), { kind: "none" });
  assert.deepEqual(readQuery("App  TSX"), { kind: "name", words: ["app", "tsx"] });
  assert.deepEqual(readQuery("? useState "), { kind: "text", text: "useState" });
  assert.deepEqual(readQuery("?"), { kind: "none" });
});

test("filterPaths: every word, own name first, then shorter", () => {
  const paths = ["web/App.tsx", "web/apps/list.ts", "server/app.ts", "docs/x.md"];
  assert.deepEqual(filterPaths(paths, ["app"]), ["web/App.tsx", "server/app.ts", "web/apps/list.ts"]);
  assert.deepEqual(filterPaths(paths, ["web", "tsx"]), ["web/App.tsx"]);
  // A Turkish İ in a file's name counts as i, as in the sidebar search (find.ts): "istanbul" finds it.
  assert.deepEqual(readQuery("İSTANBUL"), { kind: "name", words: ["istanbul"] });
  assert.deepEqual(filterPaths(["src/İstanbul.ts", "src/plain.ts"], ["istanbul"]), ["src/İstanbul.ts"]);
});

test("groupHits keeps the files' order", () => {
  const g = groupHits([{ path: "b", line: 1 }, { path: "a", line: 2 }, { path: "b", line: 3 }]);
  assert.deepEqual(g.map((x) => [x.path, x.hits.length]), [["b", 2], ["a", 1]]);
});

test("foldersTo", () => {
  assert.deepEqual(foldersTo("a/b/c.ts"), ["a", "a/b"]);
  assert.deepEqual(foldersTo("c.ts"), []);
});

test("open and close files", () => {
  let s = openFile(NO_FILES, "a.ts");
  s = openFile(s, "b.ts", 12);
  assert.deepEqual(s, { open: ["a.ts", "b.ts"], active: "b.ts", line: 12 });
  s = openFile(s, "a.ts");
  assert.deepEqual(s, { open: ["a.ts", "b.ts"], active: "a.ts" });
  assert.deepEqual(closeFile(s, "a.ts"), { open: ["b.ts"], active: "b.ts" });
  assert.deepEqual(closeFile({ open: ["a", "b", "c"], active: "c" }, "c"), { open: ["a", "b"], active: "b" });
  assert.deepEqual(closeFile({ open: ["a"], active: "a" }, "a"), { open: [], active: null });
});

test("readOpen drops broken values", () => {
  assert.deepEqual(readOpen(null), NO_FILES);
  assert.deepEqual(readOpen({ open: ["a", "a", 3, ""], active: "x" }), { open: ["a"], active: "a" });
});

test("chatPath: paths of the folder, with lines; not commands, URLs or words", () => {
  const cwd = "/home/u/proj";
  assert.deepEqual(chatPath("web/App.tsx", cwd), { path: "web/App.tsx" });
  assert.deepEqual(chatPath("web/App.tsx:120", cwd), { path: "web/App.tsx", line: 120 });
  assert.deepEqual(chatPath("./a.md:3:7", cwd), { path: "a.md", line: 3 });
  assert.deepEqual(chatPath("README.md", cwd), { path: "README.md" });
  assert.deepEqual(chatPath("/home/u/proj/server/x.ts:9", cwd), { path: "server/x.ts", line: 9 });
  assert.deepEqual(chatPath(".github/workflows/ci.yml", cwd), { path: ".github/workflows/ci.yml" });
  assert.equal(chatPath("/etc/passwd", cwd), null);
  assert.equal(chatPath("/home/u/project2/a.ts", cwd), null);
  assert.equal(chatPath("pnpm test", cwd), null);
  assert.equal(chatPath("https://example.com/a.js", cwd), null);
  assert.equal(chatPath("useState", cwd), null);
  assert.equal(chatPath("1.5", cwd), null);
  assert.equal(chatPath("../x.ts", cwd), null);
  assert.equal(chatPath("~/.zshrc", cwd), null);
  assert.equal(chatPath("a/b", cwd), null);
});

test("chatPath: route folders and files of Next.js, SvelteKit, Remix and TanStack Router are paths", () => {
  const cwd = "/home/u/proj";
  assert.deepEqual(chatPath("app/(marketing)/about/page.tsx", cwd), { path: "app/(marketing)/about/page.tsx" });
  assert.deepEqual(chatPath("src/routes/(app)/+page.svelte:12", cwd), { path: "src/routes/(app)/+page.svelte", line: 12 });
  assert.deepEqual(chatPath("app/(.)photo/[id]/page.tsx", cwd), { path: "app/(.)photo/[id]/page.tsx" });
  assert.deepEqual(chatPath("app/routes/posts.$postId.tsx", cwd), { path: "app/routes/posts.$postId.tsx" });
  assert.deepEqual(chatPath("src/routes/$postId.tsx", cwd), { path: "src/routes/$postId.tsx" });
  assert.deepEqual(chatPath("app/blog/[...slug]/page.tsx", cwd), { path: "app/blog/[...slug]/page.tsx" });
  // Shell words and calls stay code.
  for (const s of ["$HOME/x.ts", "$(pwd)/a.ts", "fn(a.ts)", "(a.ts)", "app/(a/b.ts", "app/x$.ts", "app/$(pwd)/a.ts", "app/`x`/a.ts", "app/(a;b)/c.ts"]) assert.equal(chatPath(s, cwd), null, s);
});

test("chatPath: a range of lines opens at its first line", () => {
  const cwd = "/home/u/proj";
  assert.deepEqual(chatPath("web/App.tsx:120-135", cwd), { path: "web/App.tsx", line: 120 });
  assert.equal(chatPath("web/App.tsx:120-", cwd), null);
});

test("shortUrl: folder files, preview files and web pages", async () => {
  const { shortUrl } = await import("./filetree.ts");
  assert.equal(shortUrl("/home/u/p/docs/a.md", "/home/u/p"), "docs/a.md");
  assert.equal(shortUrl("/preview/abc-1/docs/a%20b.md", "/home/u/p"), "docs/a b.md");
  assert.equal(shortUrl("http://localhost:5173/x", "/home/u/p"), "localhost:5173/x");
});

test("markOf: new, deleted, changed and in conflict", () => {
  assert.equal(markOf("??"), "N");
  assert.equal(markOf("A"), "N");
  assert.equal(markOf("D"), "D");
  assert.equal(markOf("M"), "M");
  assert.equal(markOf("R"), "M");
  assert.equal(markOf("AM"), "N");
  // A conflict is its own mark, whatever letters it holds (AA has an A, DD a D, UU a U).
  assert.equal(markOf("AA"), "C");
  assert.equal(markOf("DD"), "C");
  assert.equal(markOf("UU"), "C");
  assert.equal(markOf("DU"), "C");
});

test("marksFrom: each file's mark, and every folder that leads to a change", () => {
  const m = marksFrom([{ path: "src/a/x.ts", status: "M" }, { path: "src/new.md", status: "??" }, { path: "gone.txt", status: "D" }]);
  assert.deepEqual([...m.files], [["src/a/x.ts", "M"], ["src/new.md", "N"], ["gone.txt", "D"]]);
  assert.deepEqual([...m.folders].sort(), ["src", "src/a"]);
  // A deleted file marks no folder: it is not in the tree, and a deletion does not reach the parents (as in VS Code).
  assert.equal(marksFrom([{ path: "docs/old.md", status: "D" }]).folders.size, 0);
  // A file at the top holds no folder, and no change holds none.
  assert.equal(marksFrom([{ path: "README.md", status: "M" }]).folders.size, 0);
  assert.equal(marksFrom([]).files.size, 0);
  // A conflict reaches its folders and marks them apart from an ordinary change.
  const c = marksFrom([{ path: "a/b/x.ts", status: "UU" }, { path: "a/y.ts", status: "M" }, { path: "z/w.ts", status: "M" }]);
  assert.equal(c.files.get("a/b/x.ts"), "C");
  assert.deepEqual([...c.conflicts].sort(), ["a", "a/b"]);
  assert.deepEqual([...c.folders].sort(), ["a", "a/b", "z"]);
  // A stray trailing slash or an empty path does not make a mark of its own.
  assert.deepEqual([...marksFrom([{ path: "dir/", status: "??" }, { path: "", status: "M" }]).files], [["dir", "N"]]);
});
