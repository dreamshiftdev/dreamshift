// Runs the real useAttachments in React without a browser; Vite loads its .tsx file.
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { runnerImport } from "vite";
import { until } from "../server/testuntil.ts";

test("a file whose upload ends after the chat was left is still in that chat's box", async () => {
  const el = { nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", addEventListener() {}, removeEventListener() {}, textContent: "", ownerDocument: { nodeType: 9, addEventListener() {}, removeEventListener() {}, defaultView: globalThis, activeElement: null } };
  const store = new Map<string, string>();
  let uploaded = () => {};
  const gate = new Promise<void>((r) => (uploaded = r));
  const fetch = async () => (await gate, new Response('{"path":"/up/a.txt","name":"a.txt","size":1}', { headers: { "content-type": "application/json" } }));
  Object.assign(globalThis, { window: globalThis, document: el.ownerDocument, HTMLIFrameElement: class {}, IS_REACT_ACT_ENVIRONMENT: true, addEventListener() {}, removeEventListener() {}, fetch, localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) } });
  const { useAttachments } = (await runnerImport<typeof import("./Attach.tsx")>(fileURLToPath(new URL("./Attach.tsx", import.meta.url)))).module;
  let box!: ReturnType<typeof useAttachments>;
  const root = createRoot(el as unknown as Element);
  await act(async () => root.render(createElement(() => ((box = useAttachments({}, "files:t1")), null))));
  await act(async () => box.add([new File(["x"], "a.txt")]));
  await act(async () => root.unmount());
  await act(async () => (uploaded(), await until("the finished upload to be kept", () => store.get("files:t1")?.includes("/up/a.txt"), 5000)));
});
