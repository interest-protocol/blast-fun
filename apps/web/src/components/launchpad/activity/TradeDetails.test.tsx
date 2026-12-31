import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { TradeRowProps } from "./TradeRow.tsx";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const { SocialAccountContext } = await import("#web/components/social/use-social-account.ts");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { TradeInspection } = await import("./TradeInspection.tsx");
const { TradeRow, TradeRows } = await import("./TradeRow.tsx");

const mine = "0x" + "a".repeat(64), theirs = "0x" + "b".repeat(64);
const trade: TradeRowProps = {
  position: "3:1:0:0", side: "sell", value: "$1.2K", usd: "1200", at: "$18K", did: null, coins: { atoms: "2500012", decimals: 2, symbol: "PICO" },
  paid: { atoms: "1200345678", decimals: 6, symbol: "USDC", fee: 1_000n }, profile: null, wallet: theirs, timestampMs: 0, digest: "5".repeat(43) + "6",
  explorer: { environment: "production", explorer: { baseUrl: "https://suivision.xyz" } }, entering: false, leaving: false, big: false,
};

async function open(t: TestContext, props: Partial<TradeRowProps> = {}) {
  t.mock.method(globalThis, "fetch", async () => Response.json({}, { status: 404 }));
  const page = dom.document.createElement("div");
  page.dataset.blastUi = "";
  dom.document.body.append(page);
  const client = createTestQueryClient(), root = createRoot(page);
  t.after(async () => { await act(async () => { root.unmount(); setShellPref("amountsHidden", false); }); client.clear(); page.remove(); });
  await act(async () => root.render(withQueryClient(client, <SocialAccountContext value={{ account: { callsign: "me", wallets: [{ address: mine }] } } as never}>
    <TradeInspection coin={null} launch="0x1" page="/coin/0x1" dev={null}><TradeRows><ol><TradeRow {...trade} {...props} /></ol></TradeRows></TradeInspection>
  </SocialAccountContext>)));
  const dollars = page.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!;
  await act(async () => { dollars.focus(); dollars.click(); });
  await waitFor(() => dom.document.querySelector('[role="dialog"]') !== null, "the trade's window");
  return { dialog: dom.document.querySelector<HTMLElement>('[role="dialog"]')! };
}

// Fails if exact amounts can be read only from a tooltip, or a phone has no way to the transaction.
test("a press on the dollars opens the trade in full: every digit to copy, its link and its transaction", async t => {
  const { dialog } = await open(t);
  const copies = [...dialog.querySelectorAll("[data-copy-value]")].map(node => node.getAttribute("aria-label"));
  assert.deepEqual(copies, ["Copy full amount: 25,000.12 PICO", "Copy full amount received: 1,200.345678 USDC", `Copy full link to this trade: ${dom.window.location.origin}/coin/0x1?activity=3%3A1%3A0%3A0`]);
  assert.match(dialog.textContent!, /Sell.*Trade fee0\.001 USDC/);
  assert.match(dialog.querySelector<HTMLAnchorElement>("a[target=_blank]")!.href, new RegExp(trade.digest!));
});

test("the viewer's own amounts stay hidden in it while they hide their balances", async t => {
  const { dialog } = await open(t, { wallet: mine });
  await act(async () => setShellPref("amountsHidden", true));
  assert.doesNotMatch(dialog.innerHTML, /25,000|1,200|1\.2K|0\.001/);
  assert.match(dialog.textContent!, /Market cap\$18K/);
});
