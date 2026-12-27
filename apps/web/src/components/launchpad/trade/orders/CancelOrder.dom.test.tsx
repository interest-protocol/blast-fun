import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import type { Order } from "./order-history.ts";

const ADDRESS = `0x${"a".repeat(64)}`;
// The wallet is the only thing faked: the request and its answer are the site's.
const fakes: Readonly<Record<string, string>> = {
  CoinTradeSignerProvider: `export const useActiveTradeSigner = () => ({ address: "${ADDRESS}", signPersonalMessage: async () => { if (globalThis.signs) return "AA=="; throw new Error("The wallet said no"); } });`,
  "use-active-wallet": `export const useActiveWallet = () => ({ wallet: { address: "${ADDRESS}" } });`,
};
registerHooks({ resolve(specifier, context, next) {
  const fake = fakes[/([^/]+?)(?:\.tsx?)?$/.exec(specifier)?.[1] ?? ""];
  return fake ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(fake)}` } : next(specifier, context);
} });

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { saveCredential } = await import("./aftermath-orders.ts");
const { CancelOrder } = await import("./OrderDetail.tsx");

const lost = async () => { throw new TypeError("Failed to fetch"); };
for (const [name, answer, signed, ending] of [
  ["went through", async () => Response.json(true), true, 1],
  ["lost its answer", lost, true, 1],
  ["broke off on the server", async () => new Response("", { status: 502 }), true, 1],
  ["was refused", async () => new Response("", { status: 400 }), true, 0],
  ["lost its answer in a browser that keeps nothing", async (input: RequestInfo | URL) => String(input).includes("cancel") ? lost() : Response.json(true), "unkept", 1],
  ["was not signed", lost, false, 0],
] as const) test(`a cancel that ${name} ${ending ? "may have ended the order" : "leaves the order as it was"}`, async (t) => {
  t.mock.method(globalThis, "fetch", answer);
  Object.assign(globalThis, { signs: signed === "unkept" });
  if (signed === "unkept") t.mock.method(Object.getPrototypeOf(globalThis.localStorage), "setItem", () => { throw new Error("full"); });
  else if (signed) saveCredential(ADDRESS, { bytes: "AA==", signature: "AA==" });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const client = createTestQueryClient();
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
    globalThis.localStorage.clear();
  });
  let told = 0;
  await act(async () => root.render(withQueryClient(client, <CancelOrder address={ADDRESS} onEnding={() => { told += 1; }} order={{ id: "0x1", dca: null } as unknown as Order} reserved="10 SUI" />)));
  const press = (word: string) => act(async () => [...host.querySelectorAll("button")].find((button) => button.textContent === word)!.click());
  await press("Cancel order");
  await press("Confirm cancel");
  await waitFor(() => /Cancellation (requested|unconfirmed)/.test(host.textContent!), "the answer");
  assert.equal(told, ending);
});
