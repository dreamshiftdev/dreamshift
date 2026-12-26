import assert from "node:assert/strict";
import { test } from "node:test";
import { headline, noMarks, plainLine } from "./headline.ts";

test("a name with underscores keeps them", () => {
  assert.equal(headline("Fixed the `parse_date` helper in date_utils.ts. 3 tests fixed."), "Fixed the parse_date helper in date_utils.ts.");
  assert.equal(noMarks("Set MAX_RETRIES and __init__ in my_config.py"), "Set MAX_RETRIES and init in my_config.py");
  assert.equal(noMarks("snake_case_name and class_"), "snake_case_name and class_");
});

test("emphasis marks still go", () => {
  assert.equal(noMarks("_Done_, **all** tests __pass__ with `pnpm test`"), "Done, all tests pass with pnpm test");
  assert.equal(headline("## **Fixed** the [login page](https://example.com/x). More."), "Fixed the login page.");
  assert.equal(headline("\n\n> _Shipped_ it!"), "Shipped it!");
});

test("a numbered list ahead of the first sentence is not the sentence", () => {
  assert.equal(headline("1. Fixed the login bug.\n2. Added tests."), "Fixed the login bug.");
  assert.equal(headline("- 2. step one done. Then more."), "step one done.");
  assert.equal(headline("3) **Shipped** it! Next."), "Shipped it!");
  assert.equal(headline("+ Moved the files. Done."), "Moved the files.");
  assert.equal(headline("2026 was the year. More."), "2026 was the year.");
});

test("headline: a sign that is no list or heading mark stays", () => {
  assert.equal(headline("#4512 is fixed. More."), "#4512 is fixed.");
  assert.equal(headline("- #4512: **merged**. More."), "#4512: merged.");
  assert.equal(headline("--force works now."), "--force works now.");
  assert.equal(headline("---\n\n* Moved the files."), "Moved the files.");
});

test("inline code keeps its signs, only its backticks go", () => {
  assert.equal(noMarks("Fixed `__init__.py` and `**kwargs`"), "Fixed __init__.py and **kwargs");
  assert.equal(headline("Moved `__main__.py` into `src/`. Then more."), "Moved __main__.py into src/.");
  assert.equal(noMarks("**Shipped** `_private` and _this_"), "Shipped _private and this");
  assert.equal(noMarks("a `b\nc `__init__.py` _x_"), "a b\nc __init__.py x");
});

test("a link reads as its text, outside inline code", () => {
  assert.equal(plainLine("Merge [the PR](https://example.com/pull/1) now?"), "Merge the PR now?");
  assert.equal(noMarks("See [**the docs**](https://example.com/d) and `[x](y)`"), "See the docs and [x](y)");
  assert.equal(headline("Renamed [`user_id`](https://example.com/a) and ![logo](a.png). More."), "Renamed user_id and logo.");
  assert.equal(noMarks("[Rust](https://w.org/Rust_(lang)) and [`**kwargs`](u)"), "Rust and **kwargs");
  assert.equal(noMarks("Check [draft\nSee [the PR](u)"), "Check [draft\nSee the PR");
});

test("a star that is no emphasis stays: a product, a glob, a path", () => {
  assert.equal(headline("Raised the timeout to 5 * 60 * 1000 ms. More."), "Raised the timeout to 5 * 60 * 1000 ms.");
  assert.equal(noMarks("Deleted *.log and *.tmp, kept src/*.ts and lib/*.ts"), "Deleted *.log and *.tmp, kept src/*.ts and lib/*.ts");
  assert.equal(noMarks("*.log,*.tmp and COUNT(*) + SUM(*)"), "*.log,*.tmp and COUNT(*) + SUM(*)");
  assert.equal(noMarks("src/**/*.ts and **/*.md, 2 ** 8"), "src/**/*.ts and **/*.md, 2 ** 8");
});

test("emphasis with stars still goes, also around code and when its end is cut off", () => {
  assert.equal(noMarks("***Both***, *one*, **a *b* c** and *a **b** c*"), "Both, one, a b c and a b c");
  assert.equal(noMarks("*see `*args` now* and **`x` too**"), "see *args now and x too");
  assert.equal(noMarks("**web/** changed, **cut off"), "web/ changed, cut off");
  assert.equal(plainLine("Pick:\n* one\n* two"), "Pick: one two");
  assert.equal(plainLine("* * *\nFixed it."), "Fixed it.");
  assert.equal(noMarks("**iOS**/**Android** and *one*/*two*"), "iOS/Android and one/two");
  assert.equal(noMarks("修复了*登录*问题"), "修复了登录问题");
  assert.equal(noMarks("*See the **docs*** and ***Note:** read this*"), "See the docs and Note: read this");
});

test("plainLine: a folded card's question without its marks, on one line", () => {
  assert.equal(plainLine("Ship **it** now?"), "Ship it now?");
  assert.equal(plainLine("## Rename `user_id`?\n\n> in #4512"), "Rename user_id? in #4512");
});
