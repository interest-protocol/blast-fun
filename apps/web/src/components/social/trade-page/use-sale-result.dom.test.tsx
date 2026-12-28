import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { PnlCard } from "#web/components/blast-ui/blocks/profile/pnl-card.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom("http://127.0.0.1/portfolio");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { ToastRoute } = await import("#web/components/blast-ui/Toasts.tsx");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { useSaleResult } = await import("./use-sale-result.ts");

const WALLET = `0x${"1".repeat(64)}`, COIN = `0x${"7".repeat(64)}::moon::MOON`;

/** Sells `digest` in a wallet whose record lists `sales`, and waits until the record was asked. */
async function sell(t: TestContext, sales: Readonly<Record<string, string | null>>, digest: string | null, leave = false) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let asked = 0;
  const said: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL) => {
    if (!String(url).includes("smart-money")) return Response.json({}, { status: 503 });
    asked += 1;
    const trades = Object.entries(sales).map(([id, profitUsd]) => ({ digest: id, position: id, profitUsd: profitUsd ?? "0", wallet: WALLET, callsign: null, side: "sell", coin: COIN, timestampMs: 1_000 }));
    return Response.json({ asOfMs: 1, checkpoint: "1", wallets: [], trades, next: null });
  });
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const client = createTestQueryClient();
  t.after(async () => { t.mock.timers.reset(); await act(async () => root.unmount()); client.clear(); });
  let sold!: ReturnType<typeof useSaleResult>;
  function Page() {
    sold = useSaleResult({ address: WALLET, hidden: false, nameOf: () => "MOON", onCard: (_card: PnlCard) => undefined });
    return null;
  }
  await act(async () => root.render(withQueryClient(client, <ToastRoute show={(title) => said.push(title)}><SocialViewerProvider signedIn getAccessToken={async () => null}><Page /></SocialViewerProvider></ToastRoute>)));
  if (leave) await act(async () => root.render(null));
  let over = false;
  void sold(COIN, digest).then(() => { over = true; });
  for (let step = 0; step < 60 && !over; step++) {
    t.mock.timers.tick(1_000);
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
  }
  return { over, asked, said };
}

test("a loss says nothing, also when another sale of the coin made more at the same time", async (t) => {
  assert.deepEqual(await sell(t, { elsewhere: "50", here: "-10" }, "here"), { over: true, asked: 1, said: [] });
});

test("a profit is told as its own", async (t) => {
  assert.deepEqual((await sell(t, { elsewhere: "-50", here: "10.5" }, "here")).said, ["MOON sold, +$10.50"]);
});

test("a sale that is not listed in time is not guessed at", async (t) => {
  assert.deepEqual(await sell(t, { elsewhere: "50" }, "here"), { over: true, asked: 3, said: [] });
});

test("a sale without a known transaction is not guessed at", async (t) => {
  assert.deepEqual(await sell(t, { elsewhere: "50" }, null), { over: true, asked: 0, said: [] });
});

test("a sale that ends after its page was left says nothing", async (t) => {
  assert.deepEqual(await sell(t, { here: "10.5" }, "here", true), { over: true, asked: 0, said: [] });
});
