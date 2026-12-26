import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { installTestDom } from "#web/test/fixtures/social/test-dom.ts";
import type { PersonTrade } from "./people-bubbles.ts";
import type { MinTradeSize } from "./marker-filter.ts";
import type { TradesFrom } from "./sized-trades.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ChartCoin } = await import("./chart-coin.ts");
const { ChartTradesFrom, keepSizedTrades, sizedPersonTrades, useWiderTrades } = await import("./sized-trades.ts");
const { parseSizedTradesPage } = await import("@blast/core/modules/launchpad-contract/venue-history.ts");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");

const CETUS = JSON.parse(readFileSync(new URL("../../../../../../packages/core/test/fixtures/modules/launchpad-contract/fixtures/v1-pool-trades-cetus.json", import.meta.url), "utf8"));
const COIN = `0x${"3".repeat(64)}::froggy::FROGGY`;
const POOL: string = CETUS.trades[0].pool_key;
const SUI = { decimals: 9, usd: "3" };
const FROM: TradesFrom = { source: { coinType: COIN }, expected: null, pools: [POOL] };
const live = (id: string, usd: number | null, timestampMs = Number(id.split(":")[0])) =>
  ({ id, address: "0xa", timestampMs, side: "buy", usd, labels: [] }) satisfies PersonTrade;

test("a trade on another pool keeps its dollars, not an amount in a coin the chart is not priced in", () => {
  const page = parseSizedTradesPage(FROM.source, {}, CETUS);
  const [own] = sizedPersonTrades(page, page.trades[0]!.trader, [POOL], SUI);
  assert.equal(own!.quote, page.trades[0]!.quoteAmount);
  assert.ok(own!.labels.includes("deployer"), "the launch wallet's trades stay the Dev layer's");
  const [other] = sizedPersonTrades(page, null, [], SUI);
  assert.equal(other!.quote, null);
  assert.equal(other!.usd, own!.usd);
});

/** On 2026-12-25 NOGAS, paid in USDSUI, was served no dollars: the chart kept a 1 cent sale under "Trades of $500 or more". */
test("a trade served without dollars is what was paid times the paying coin's price now, and unknown without one", () => {
  const paid = (atoms: string) => parseSizedTradesPage(FROM.source, {}, { ...CETUS, trades: [{ ...CETUS.trades[0], volume_usd: null, quote_amount: atoms }] });
  assert.equal(sizedPersonTrades(paid("2000000000"), null, [POOL], SUI)[0]!.usd, 6, "2 SUI at $3");
  const page = paid("13643");
  const usd = (deployer: string | null, pools: readonly string[], rate: string | null) => sizedPersonTrades(page, deployer, pools, { decimals: 6, usd: rate })[0]!.usd;
  assert.equal(usd(null, [POOL], "1"), 0.013643);
  assert.equal(usd(null, [POOL], null), null, "no price yet");
  assert.equal(usd(null, [], "1"), null, "paid in another coin");
  assert.equal(usd(page.trades[0]!.trader, [POOL], "1"), null, "the dev's sizes come from their own history");
});

test("a big live trade stays after the tape rolls past it, and a small one never takes its place", () => {
  const held = keepSizedTrades([], [live("2:0:0:0", 3), live("1:0:0:0", 40)], 10);
  assert.deepEqual(held.map(({ id }) => id), ["1:0:0:0"]);
  assert.equal(keepSizedTrades(held, [live("3:0:0:0", 2)], 10), held);
  assert.deepEqual(keepSizedTrades(held, [live("4:0:0:0", 90)], 10).map(({ id }) => id), ["4:0:0:0", "1:0:0:0"]);
});

test("the marks reach past the tape, once per size, and say where they begin", async () => {
  const paths: string[] = [];
  const previous = globalThis.fetch;
  globalThis.fetch = async input => {
    const path = String(input);
    const provenance = { ...CETUS.provenance, observed_ms: Date.now(), timestamp_ms: Date.now(), lag_ms: 0 };
    if (path.endsWith("/status")) return Response.json({ provenance });
    paths.push(path);
    return Response.json({ ...CETUS, provenance, searched_to: path.includes("min_usd") ? { cursor: "1:0:0:0", timestamp_ms: 5 } : null });
  };
  const client = createTestQueryClient();
  const host = document.createElement("div");
  const root = createRoot(host);
  let seen: ReturnType<typeof useWiderTrades> | undefined;
  // Kept from every render: the answer can land within the one `act` below.
  let everWaited = false;
  function Probe({ tape, min, enabled }: Readonly<{ tape: readonly PersonTrade[]; min: MinTradeSize; enabled: boolean }>) {
    const wider = useWiderTrades(tape, min, enabled, SUI);
    return <output ref={() => { seen = wider; everWaited ||= wider.waiting; }} />;
  }
  const show = async (tape: readonly PersonTrade[], min: MinTradeSize, enabled = true, from = FROM) => {
    everWaited = false;
    await act(async () => root.render(withQueryClient(client, <ChartCoin value={COIN}><ChartTradesFrom value={from}><Probe tape={tape} min={min} enabled={enabled} /></ChartTradesFrom></ChartCoin>)));
    waited.push(everWaited);
    await act(async () => settleQueries(client));
    assert.equal(seen!.waiting, false);
  };
  const waited: boolean[] = [];
  try {
    const tape = [live("999999999:0:0:0", 60)];
    await show(tape, 10, false);
    assert.deepEqual(paths, [], "nothing is read while the overlay is off");
    assert.equal(seen!.trades, tape);
    await show(tape, 10);
    assert.deepEqual(paths, [`/api/launchpad/market/coins/${COIN}/trades?limit=150&min_usd=10`]);
    assert.equal(seen!.trades.length, CETUS.trades.length + 1);
    assert.equal(seen!.sinceMs, 5);
    const rolled = [live("1000000000:0:0:0", 1)];
    await show(rolled, 10);
    assert.ok(seen!.trades.some(({ id }) => id === tape[0]!.id), "the $60 trade outlives the tape");
    assert.equal(paths.length, 1, "live trades cost no read");
    const both: PersonTrade = { ...live(CETUS.trades[0].cursor, 60), address: "0xnamed" };
    await show([...rolled, both], 10);
    assert.deepEqual(seen!.trades.filter(({ id }) => id === both.id), [both], "a trade in the list and on the tape is one mark, the tape's");
    await show(rolled, 10, true, { ...FROM, pools: [`blast_curve:0x${"1".repeat(64)}`, POOL] });
    assert.ok(seen!.trades.some(({ id }) => id === tape[0]!.id), "a coin that graduates keeps its live trades");
    assert.equal(paths.length, 2, "and its list is read again, for its new pool");
    assert.equal(paths[1], paths[0]);
    await show(rolled, 0);
    assert.equal(paths.at(-1), `/api/launchpad/market/coins/${COIN}/trades?limit=150`);
    assert.equal(seen!.sinceMs, null, "every size, back to the first trade");
    assert.deepEqual([waited[0], waited[1], waited[2], waited.at(-1)], [false, true, false, true], "earlier trades are on their way for a new size only");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
    client.clear();
  }
});
