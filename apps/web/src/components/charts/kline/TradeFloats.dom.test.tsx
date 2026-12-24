import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import type { MarketTrade } from "#web/components/launchpad/market-stream-hub.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MarketStreamHub } = await import("#web/components/launchpad/market-stream-hub.ts");
const { installLiveSocket } = await import("../../../../test/fixtures/lib/live-socket.testing.ts");
const { SocialAccountContext } = await import("#web/components/social/use-social-account.ts");
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const { ChartCoin } = await import("./chart-coin.ts");
const { TradeFloats } = await import("./TradeFloats.tsx");

// Fails if hidden balances let the viewer's own amount float up the chart, or stop another trader's.
test("while the viewer hides their balances, a trade that is or may be theirs does not float", async (t) => {
  type Listener = Parameters<InstanceType<typeof MarketStreamHub>["observe"]>[1];
  let listener: Listener | undefined;
  const live = installLiveSocket();
  t.mock.method(MarketStreamHub.prototype, "observe", (_coin: string, next: Listener) => { listener = next; return () => {}; });
  const page = document.body.appendChild(document.createElement("div"));
  document.body.setAttribute("data-blast-ui", "");
  const root = createRoot(page);
  t.after(async () => {
    await act(async () => root.unmount());
    page.remove();
    live.restore();
    setShellPref("amountsHidden", false);
    document.body.removeAttribute("data-blast-ui");
  });
  await act(async () => setShellPref("amountsHidden", true));
  const mine = `0x${"a".repeat(64)}`;
  const viewer = { status: "ready", account: { callsign: "kai", wallets: [{ address: mine }] } } as unknown as Parameters<typeof SocialAccountContext>[0]["value"];
  await act(async () => root.render(<SocialAccountContext value={viewer}>
    <ChartCoin value="0x2::test::TEST"><TradeFloats hidden={false} /></ChartCoin>
  </SocialAccountContext>));
  const trade = (cursor: string, trader: string | null, volumeUsd: string, side = "buy") => act(async () =>
    listener!.trade!({ trade: { cursor, trader, volumeUsd, side, timestampMs: Date.now() } } as MarketTrade));
  await trade("10:0:1:0", mine, "700");
  await trade("11:0:1:0", null, "800");
  assert.equal(page.textContent, "");
  await trade("12:0:1:0", `0x${"b".repeat(64)}`, "900");
  assert.match(page.textContent, /\$900/);
  await act(async () => setShellPref("amountsHidden", false));
  // A sell, as a second buy this soon joins the first one's row.
  await trade("13:0:1:0", mine, "700", "sell");
  assert.match(page.textContent, /\$700/);
});
