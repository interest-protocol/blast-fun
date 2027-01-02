import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import type { MarketTrade } from "#web/components/launchpad/market-stream-hub.ts";

installTestDom();
const { act, useContext } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MarketStreamHub } = await import("#web/components/launchpad/market-stream-hub.ts");
const { installLiveSocket } = await import("../../../../test/fixtures/lib/live-socket.testing.ts");
const { SocialAccountContext } = await import("#web/components/social/use-social-account.ts");
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const { ChartCoin, LandedFloats } = await import("./chart-coin.ts");
const { FloatRows, HeldFloats, LandedRows, TradeFloats } = await import("./TradeFloats.tsx");
const { NO_FLOATS } = await import("./trade-floats.ts");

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
  await act(async () => setShellPref("amountsHidden", true));
  assert.equal(page.textContent, "", "what already shows goes with the setting");
});

// Fails if a reconnect's old trades float as new ones, one told twice counts twice, or a candle takes another pool's trade.
test("only a trade as it lands floats, once, and beside a candle only what is in it", async (t) => {
  type Listener = Parameters<InstanceType<typeof MarketStreamHub>["observe"]>[1];
  let listener: Listener | undefined;
  const live = installLiveSocket();
  t.mock.method(MarketStreamHub.prototype, "observe", (_coin: string, next: Listener) => { listener = next; return () => {}; });
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  t.after(async () => {
    await act(async () => root.unmount());
    page.remove();
    live.restore();
  });
  const show = (pools?: readonly string[]) => act(async () => root.render(
    <ChartCoin value="0x2::test::TEST"><TradeFloats hidden={false} beside={{ x: 1, y: 1 }} pools={pools} /></ChartCoin>));
  let cursor = 10;
  const trade = (volumeUsd: string, more: object = {}, over: object = {}) => act(async () => listener!.trade!({
    poolKey: "cetus:0x1", ...more, trade: { cursor: `${cursor++}:0:1:0`, trader: null, volumeUsd, side: "buy", price: "1", timestampMs: Date.now(), ...over } } as MarketTrade));
  await show(["cetus:0x1"]);
  await trade("500", { historical: true });
  await trade("501", { unseen: true });
  await trade("502", { poolKey: "bluefin:0x2" });
  await trade("503", {}, { price: null });
  assert.equal(page.textContent, "");
  await trade("504", {}, { cursor: "50:0:1:0" });
  await trade("504", {}, { cursor: "50:0:1:0" });
  assert.match(page.textContent, /\$504$/);
  await trade("9000", { }, { kind: "opening_round_fill" });
  assert.doesNotMatch(page.textContent, /9/, "an opening round's fill is no trade of its own");
});

test("a row without room is hidden, on its own side only", async (t) => {
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  t.after(async () => { await act(async () => root.unmount()); page.remove(); });
  const row = (key: string, side: "buy" | "sell") => ({ key, side, usd: 100, count: 1, tier: "big", bornAt: 0, lastAt: 0 }) as const;
  const floats = [row("1", "buy"), row("2", "sell"), row("3", "buy"), row("4", "sell")];
  await act(async () => root.render(<FloatRows state={{ ...NO_FLOATS, floats }} hidden={false} beside={{ x: 1, y: 30, above: 1, below: 2 }} />));
  assert.deepEqual([...page.querySelectorAll("[data-tier]")].map((each) => each.hasAttribute("data-past")), [true, false, false, false]);
});

// Fails if the buy that draws a coin's first candle has no row beside it: its chart is not there yet when it lands.
test("a coin's first trade has its row once the chart it draws is there", async (t) => {
  type Listener = Parameters<InstanceType<typeof MarketStreamHub>["observe"]>[1];
  let listener: Listener | undefined;
  const live = installLiveSocket();
  t.mock.method(MarketStreamHub.prototype, "observe", (_coin: string, next: Listener) => { listener = next; return () => {}; });
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  t.after(async () => {
    await act(async () => root.unmount());
    page.remove();
    live.restore();
  });
  let drawn = ["cetus:0x2"];
  const Chart = () => <LandedRows held={useContext(LandedFloats)!} hidden={false} beside={{ x: 1, y: 1 }} pools={drawn} />;
  const show = (charted: boolean) => act(async () => root.render(
    <ChartCoin value="0x2::test::TEST"><HeldFloats live pools={["cetus:0x1"]}>{charted && <Chart />}</HeldFloats></ChartCoin>));
  await show(false);
  await act(async () => listener!.trade!({ poolKey: "cetus:0x1", trade: { cursor: "10:0:1:0", trader: null, volumeUsd: "25", side: "buy", price: "1", timestampMs: Date.now() } } as MarketTrade));
  await show(true);
  assert.equal(page.textContent, "", "the chart still draws the pool from before");
  drawn = ["cetus:0x1"];
  await show(true);
  assert.match(page.textContent, /B \$25$/);
  for (const cursor of ["11:0:1:0", "11:0:2:0"]) await act(async () => listener!.trade!({ poolKey: "cetus:0x1", trade: { cursor, trader: null, volumeUsd: "6200", side: "sell", price: "1", timestampMs: Date.now() } } as MarketTrade));
  assert.match(page.textContent, /S \$12K ×2$/, "a sum says that it is one");
});
