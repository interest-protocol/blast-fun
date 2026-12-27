import assert from "node:assert/strict";
import test from "node:test";
import { historyPnl, pnlHistory } from "@blast/server/modules/social/portfolio/pnl.ts";
import type { CostBasisRow } from "@blast/server/modules/social/portfolio/cost-basis.ts";
import type { WalletHoldings } from "@blast/server/modules/social/portfolio/wallet-holdings.ts";
import { traderHoldingsOf, traderPortfolioOf } from "./traders.ts";
import { bestOfWeek, namedResults, parseTraderResults, resultCoins, traderResults } from "./trader-results.ts";
import { salesOf, shownSales } from "./trader-sales.ts";

const NOW = Date.UTC(2026, 11, 24, 12);
const day = (date: number) => String(Date.UTC(2026, 11, date, 9));
const SYMBOLS = ["HALO", "KITE", "ORBIT", "GIFT"] as const;
type Symbol = (typeof SYMBOLS)[number];
const idOf = (symbol: Symbol) => `0x${String(SYMBOLS.indexOf(symbol) + 1).repeat(64)}`;
const metadata = SYMBOLS.map((symbol) => ({ presale_id: idOf(symbol), coin_type: `${idOf(symbol)}::coin::${symbol}`, symbol, icon_url: null, decimals: 0 }));
const row = (kind: CostBasisRow["kind"], symbol: Symbol, atoms: string, usd: string | null, date: number): CostBasisRow => ({
  kind, asset_id: idOf(symbol), presale_id: idOf(symbol), actor: "wallet", coin_amount: atoms, quote_amount: "1", quote_refund: null, usd_value: usd, timestamp_ms: day(date),
});
const hold = (symbol: Symbol, balance: string, usd_price: string) => ({
  coin_type: `${idOf(symbol)}::coin::${symbol}`, symbol, name: null, icon_url: null, decimals: 0, presale_id: idOf(symbol), balance, price: { usd_price, as_of_ms: NOW }, priceUnavailable: false,
});

test("a trader's wins, losses and holdings add up to the figure, each coin once and the biggest first", () => {
  const history = pnlHistory({ truncated: false, rows: [
    row("trade_buy", "HALO", "100", "100", 1), row("trade_sell", "HALO", "50", "80", 2),
    // All of it goes and it is bought again: held since the second buy, and one line for both sales.
    // That second sale went over two pools.
    row("trade_sell", "HALO", "20", "36", 3), row("trade_sell", "HALO", "30", "54.01", 3), row("trade_buy", "HALO", "10", "20", 4),
    row("trade_buy", "KITE", "10", "50", 5), row("trade_sell", "KITE", "10", "20", 6),
    // Bought coins that leave and come back were still bought on the 7th. The rest somebody sent.
    row("trade_buy", "ORBIT", "10", "10", 7), row("pnl_transfer_out", "ORBIT", "10", null, 8), row("pnl_transfer_in", "ORBIT", "15", null, 9),
    // Bought and sold on days 1 and 2 at no gain; what is held now is a gift.
    row("trade_buy", "GIFT", "3", "3", 1), row("trade_sell", "GIFT", "3", "3", 2), row("pnl_transfer_in", "GIFT", "5", null, 10),
  ] });
  const holdings: WalletHoldings = { sync: { status: "ready", checkpoint: "10", as_of_ms: NOW },
    holdings: [hold("HALO", "10", "1"), hold("ORBIT", "15", "4"), hold("GIFT", "5", "1")] };
  const pnl = historyPnl(history, holdings, metadata, NOW);
  const held = traderHoldingsOf(holdings, pnl, NOW)!;
  const account = { wallets: ["wallet"], history, holdings, pnl, livePnl: pnl, portfolio: traderPortfolioOf(holdings, pnl, NOW) };
  assert.equal(traderResults(account, held.slice(1), NOW), null, "lists that miss a part of the figure are no answer");
  const stored = traderResults(account, held, NOW)!;
  const { wins, losses, holding, pnl_usd } = namedResults(stored, metadata);

  assert.deepEqual([pnl_usd, wins.usd, losses.usd, holding.usd], ["60.01", "70.01", "-30.00", "20.00"]);
  assert.equal(pnl_usd, pnl.totals.total_usd);
  assert.equal(resultCoins(stored).length, 4);
  assert.deepEqual(wins.coins.map(({ symbol, cost_usd, sold_usd, amount, sales, sold_on }) => [symbol, cost_usd, sold_usd, amount, sales, sold_on]),
    [["HALO", "100.00", "170.01", "100", 2, "2026-12-03"]]);
  assert.deepEqual(losses.coins.map(({ symbol, pnl_usd: lost }) => [symbol, lost]), [["KITE", "-30.00"]]);
  assert.deepEqual(holding.coins.map((coin) => [coin.symbol, coin.value_usd, coin.bought, coin.cost_usd, coin.pnl_usd, coin.held_since]), [
    ["ORBIT", "60.00", "10", "10.00", "30.00", "2026-12-07"],
    ["HALO", "10.00", "10", "20.00", "-10.00", "2026-12-04"],
    ["GIFT", "5.00", "0", "0.00", "0.00", null],
  ]);
});

test("the week's lines hold the sales of the last seven days alone, and the best three rank the account", () => {
  const history = pnlHistory({ truncated: false, rows: [
    // Sold in two parts, one of them eight days ago, the other over two pools.
    row("trade_buy", "HALO", "100", "100", 1), row("trade_sell", "HALO", "50", "500", 16),
    row("trade_sell", "HALO", "20", "30", 20), row("trade_sell", "HALO", "20", "40", 20),
    row("trade_buy", "KITE", "10", "50", 19), row("trade_sell", "KITE", "10", "20", 21),
    row("trade_buy", "ORBIT", "10", "10", 19), row("trade_sell", "ORBIT", "5", "90", 23),
  ] }, undefined, NOW - 7 * 86_400_000);
  const holdings: WalletHoldings = { sync: { status: "ready", checkpoint: "10", as_of_ms: NOW }, holdings: [hold("HALO", "10", "1"), hold("ORBIT", "5", "4")] };
  const pnl = historyPnl(history, holdings, metadata, NOW);
  const account = { wallets: ["wallet"], history, holdings, pnl, livePnl: pnl, portfolio: traderPortfolioOf(holdings, pnl, NOW) };
  const held = traderHoldingsOf(holdings, pnl, NOW)!;
  const week = (nowMs: number) => traderResults(account, held, nowMs)!;
  assert.deepEqual(namedResults(week(NOW), metadata).week!.coins.map(({ symbol, pnl_usd, cost_usd, sold_usd, amount, sales, sold_on }) => [symbol, pnl_usd, cost_usd, sold_usd, amount, sales, sold_on]), [
    ["ORBIT", "85.00", "5.00", "90.00", "5", 1, "2026-12-23"],
    ["HALO", "30.00", "40.00", "70.00", "40", 1, "2026-12-20"],
    ["KITE", "-30.00", "50.00", "20.00", "10", 1, "2026-12-21"],
  ]);
  assert.equal(week(NOW).week!.usd, "85.00");
  assert.deepEqual(bestOfWeek(week(NOW)).map(({ pnl_usd }) => pnl_usd), ["85.00", "30.00"], "a loss is no best trade");
  // The history is kept while the days pass.
  assert.deepEqual(week(NOW + 3 * 86_400_000).week!.coins.map(({ pnl_usd }) => pnl_usd), ["85.00", "-30.00"]);
});

// The amounts of real traders on 24 December: their whole list of sales added up to a third of the figure, or to a loss.
test("a coin that also paid a reward, or that was sent on, keeps its sales in the lists", () => {
  const history = pnlHistory({ truncated: false, rows: [
    // Bought in the presale and sold out; the reward came later and is all that is left.
    row("trade_buy", "HALO", "100", "1660.86", 1), row("trade_sell", "HALO", "50", "1623.14", 2), row("trade_sell", "HALO", "50", "1376.24", 3),
    row("reward_paid", "HALO", "1", null, 4),
    // The reward came between two sales, and went with the second.
    row("trade_buy", "KITE", "100", "467.81", 1), row("trade_sell", "KITE", "50", "753.50", 2), row("reward_paid", "KITE", "1", null, 3),
    row("trade_sell", "KITE", "51", "1077.53", 4),
    // Two fifths went to another wallet at their cost.
    row("trade_buy", "ORBIT", "100", "2500", 1), row("pnl_transfer_out", "ORBIT", "40", null, 2), row("trade_sell", "ORBIT", "60", "2482.76", 3),
    row("trade_buy", "GIFT", "10", "84.34", 1), row("trade_sell", "GIFT", "10", "76.35", 2),
  ] });
  const holdings: WalletHoldings = { sync: { status: "ready", checkpoint: "10", as_of_ms: NOW }, holdings: [hold("HALO", "1", "0.69")] };
  const pnl = historyPnl(history, holdings, metadata, NOW);
  const account = { wallets: ["wallet"], history, holdings, pnl, livePnl: pnl, portfolio: traderPortfolioOf(holdings, pnl, NOW) };
  const { pnl_usd, wins, losses, holding } = namedResults(traderResults(account, traderHoldingsOf(holdings, pnl, NOW)!, NOW)!, metadata);
  const lines = ({ coins }: { coins: readonly { symbol: string; pnl_usd: string }[] }) => coins.map((coin) => [coin.symbol, coin.pnl_usd]);

  assert.deepEqual(lines(wins), [["KITE", "1363.22"], ["HALO", "1338.52"], ["ORBIT", "982.76"]]);
  assert.deepEqual(lines(losses), [["GIFT", "-7.99"]]);
  assert.deepEqual(lines(holding), [["HALO", "0.69"]]);
  assert.deepEqual([wins.usd, losses.usd, holding.usd, pnl_usd], ["3684.50", "-7.99", "0.69", "3677.20"]);
});

test("the first ten coins of each list always carry their picture; the other forty of each stay under 100 KB together", () => {
  const id = (n: number) => `0x${String(n).padStart(64, "0")}`;
  const coins = Array.from({ length: 50 }, (_, n) => ({ id: id(n), pnl_usd: "123456.78", cost_usd: "123456.78", sold_usd: "246913.56",
    amount: "123456789012345678", sales: 12, sold_on: "2026-12-03" }));
  const held = coins.map((coin) => ({ id: coin.id, pnl_usd: coin.pnl_usd, balance: coin.amount, value_usd: coin.sold_usd, bought: coin.amount,
    cost_usd: coin.cost_usd, held_since: coin.sold_on }));
  const list = <Coin>(rows: Coin[]) => ({ usd: "0.00", total: rows.length, coins: rows });
  const image = `data:image/png;base64,${"A".repeat(65_000)}`;
  const small = `data:image/png;base64,${"A".repeat(12_000)}`;
  const iconAt = (n: number) => {
    if (n < 10) return image;
    if (n < 20) return small;
    return `https://${"a".repeat(60)}/${n}.png`;
  };
  const named = namedResults({ pnl_usd: "0.00", as_of_ms: NOW, wins: list(coins), losses: list(coins), holding: list(held) },
    coins.map((coin, n) => ({ presale_id: coin.id, coin_type: `${coin.id}::coin::LONGSYMBOL`, symbol: "LONGSYMBOL",
      icon_url: iconAt(n), decimals: 9 })));
  const lists = [named.wins.coins, named.losses.coins, named.holding.coins];
  for (const rows of lists) assert.ok(rows.slice(0, 10).every(({ icon_url }) => icon_url === image));
  assert.equal(named.wins.coins[10]!.icon_url, small);
  assert.equal(named.holding.coins[10]!.icon_url, null);
  assert.match(named.holding.coins[49]!.icon_url!, /^https:/);
  assert.ok(JSON.stringify(lists.map((rows) => rows.slice(10))).length < 100_000);
});

test("one coin's sales are the ones its line counts, and make its result", () => {
  const ledger = { truncated: false, rows: [
    row("trade_buy", "HALO", "100", "100", 1), row("trade_sell", "HALO", "50", "80", 2), row("trade_sell", "KITE", "5", "9", 3),
    // One sale over two pools, then one of coins somebody sent alone, which is no result, and one of both.
    row("trade_sell", "HALO", "20", "36", 4), row("trade_sell", "HALO", "20", "30.01", 4), row("trade_sell", "HALO", "10", "12", 5),
    row("pnl_transfer_in", "HALO", "10", null, 6), row("trade_sell", "HALO", "5", "9", 7),
    row("trade_buy", "HALO", "5", "20", 8), row("trade_sell", "HALO", "10", "60", 9),
  ] };
  const sales = salesOf(ledger).get(idOf("HALO"))!;
  const line = pnlHistory(ledger).sold.get(idOf("HALO"))!;

  assert.deepEqual(sales.map(({ at }) => at), [day(2), day(4), day(5), day(9)]);
  assert.deepEqual(sales.map(({ atoms }) => Number(atoms)), [50, 40, 10, 5]);
  assert.deepEqual([sales.length, sales.reduce((all, { atoms }) => all + atoms, 0n), sales.reduce((all, { cost }) => all + cost, 0n)],
    [line.count, line.atoms, line.cost]);
  assert.equal(sales.reduce((all, { gain }) => all + gain, 0n), pnlHistory(ledger).book.coins.get(idOf("HALO"))!.realised);
});

test("no sales are listed when one of them made something nobody knows", () => {
  const rows = [row("trade_buy", "HALO", "10", "10", 1), row("trade_sell", "HALO", "5", "9", 2), row("trade_sell", "HALO", "5", null, 3)];
  assert.equal(salesOf({ truncated: false, rows }).has(idOf("HALO")), false);
});

test("a long list keeps its newest fifty sales, and counts them all", () => {
  const sales = Array.from({ length: 60 }, (_, n) => ({ wallet: "wallet", at: String(n + 1), atoms: 1n, cost: 1n, gain: 1n }));
  const { total, newest } = shownSales(sales, ["wallet"]);
  assert.deepEqual([total, newest.length, newest[0]!.at, newest[49]!.at], [60, 50, "60", "11"]);
});

test("the read takes a callsign, with or without a coin, and nothing else", () => {
  const coin = `${idOf("HALO")}::coin::HALO`;
  const parse = (query: Record<string, string>) => parseTraderResults(new URLSearchParams(query));
  assert.equal(parse({ window: "24h" }), null);
  assert.deepEqual(parse({ results: "maya" }), { callsign: "maya", coin: null });
  assert.deepEqual(parse({ results: "maya", coin }), { callsign: "maya", coin });
  const wrong: Record<string, string>[] = [{ results: "m/y" }, { results: "maya", page: "2" }, { results: "maya", coin, page: "2" }, { results: "maya", coin: "HALO" }];
  for (const query of wrong) assert.throws(() => parse(query));
});
