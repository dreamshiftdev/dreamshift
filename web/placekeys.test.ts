// The place dialog's single-key shortcuts (A, D, R, 1–9) leave Ctrl, Cmd and Alt combinations to the browser.
// Loads PlacesDialog through Vite with Surface stubbed to capture its key handler; no browser is needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

test("place dialog: Ctrl, Cmd and Alt combinations stay with the browser", async () => {
  let onKeyDown: ((e: Record<string, unknown>) => void) | undefined;
  (globalThis as Record<string, unknown>).__capturePlaceKeys = (fn: typeof onKeyDown) => (onKeyDown = fn);
  const { createServer } = await import("vite");
  const server = await createServer({
    root: fileURLToPath(new URL("..", import.meta.url)),
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true },
    plugins: [
      {
        name: "capture-surface",
        enforce: "pre",
        resolveId: (source) => (source.endsWith("surface.tsx") ? "\0capture-surface" : undefined),
        load: (id) =>
          id === "\0capture-surface"
            ? "export const Surface = (p) => { globalThis.__capturePlaceKeys(p.onKeyDown); return null; }; export const CloseButton = () => null;"
            : undefined,
      },
    ],
  });
  const realFetch = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (url: string | URL | Request) => (calls.push(String(url)), Response.json([]))) as typeof fetch;
  try {
    const { PlacesDialog } = await server.ssrLoadModule("/web/Places.tsx");
    renderToStaticMarkup(createElement(PlacesDialog, { task: { id: "t1", place: "mac" }, onClose() {}, onDone() {} }));
    assert.ok(onKeyDown, "captured the dialog's key handler");
    const keys = onKeyDown;
    const press = (key: string, mods: Record<string, boolean> = {}) => {
      let prevented = false;
      keys({
        key, code: `Key${key.toUpperCase()}`, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods,
        nativeEvent: {}, preventDefault: () => (prevented = true), stopPropagation() {},
      });
      return prevented;
    };
    for (const mod of ["ctrlKey", "metaKey", "altKey"]) {
      assert.equal(press("r", { [mod]: true }), false, mod);
      assert.deepEqual(calls, [], mod);
    }
    assert.equal(press("r"), true, "plain R still checks the places again");
    assert.deepEqual(calls, ["/api/places?fresh=1"]);
  } finally {
    globalThis.fetch = realFetch;
    delete (globalThis as Record<string, unknown>).__capturePlaceKeys;
    await server.close();
  }
});
