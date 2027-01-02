import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { createServer } from "vite";

test("a cleared GitHub App slug stays empty when the page reads the app again", async (t) => {
  const server = await createServer({ root: fileURLToPath(new URL("..", import.meta.url)), server: { middlewareMode: true }, appType: "custom", logLevel: "silent", optimizeDeps: { noDiscovery: true } });
  t.after(() => server.close());
  const { GithubSettings } = await server.ssrLoadModule("/web/GithubSettings.tsx");
  const { api } = await server.ssrLoadModule("/web/api.ts");
  const read = t.mock.method(api, "githubApp", async () => ({ own: true, slug: "my-agents", clientId: "Iv23liabc" }));
  t.mock.method(api, "setupItems", async () => ({ items: [] }));
  t.mock.timers.enable({ apis: ["setInterval"] });

  // The component draws nothing (as in unsentfiles.test.ts); the field is read from the elements the page returns.
  const doc = { nodeType: 9, addEventListener() {} };
  Object.assign(globalThis, { window: globalThis, document: doc, HTMLIFrameElement: class {}, IS_REACT_ACT_ENVIRONMENT: true });
  let page: any;
  const root = createRoot({ nodeType: 1, tagName: "DIV", ownerDocument: doc, addEventListener() {} } as unknown as Element);
  await act(async () => root.render(createElement(() => ((page = GithubSettings({})), null))));
  const find = (n: any): any => (Array.isArray(n) ? n.map(find).find(Boolean) : n?.props?.["data-testid"] === "gh-app-slug" ? n.props : n?.props && find(n.props.children));

  assert.equal(find(page).value, "my-agents");
  await act(async () => find(page).onChange({ target: { value: "" } }));
  await act(async () => t.mock.timers.tick(5000));
  assert.equal(read.mock.callCount(), 2);
  assert.equal(find(page).value, "");
  await act(async () => root.unmount());
});
