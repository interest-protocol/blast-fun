import assert from "node:assert/strict";
import test from "node:test";
import { historyPnl, pnlHistory } from "@blast/server/modules/social/portfolio/pnl.ts";
import type { CostBasisRow } from "@blast/server/modules/social/portfolio/cost-basis.ts";
import type { WalletHoldings } from "@blast/server/modules/social/portfolio/wallet-holdings.ts";
import { traderHoldingsOf, traderPortfolioOf } from "./traders.ts";
import { namedResults, resultCoins, traderResults } from "./trader-results.ts";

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
  coin_type: `${idOf(symbol)}::coin::${symbol}`, symbol, name: null, icon_url: null, decimals: 0, presale_id: idOf(symbol), balance, price: { usd_price, as_of_ms: NOW },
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
    row("pnl_transfer_in", "GIFT", "5", null, 10),
  ] });
  const holdings: WalletHoldings = { sync: { status: "ready", checkpoint: "10", as_of_ms: NOW },
    holdings: [hold("HALO", "10", "1"), hold("ORBIT", "15", "4"), hold("GIFT", "5", "1")] };
  const pnl = historyPnl(history, holdings, metadata, NOW);
  const held = traderHoldingsOf(holdings, pnl, NOW)!;
  const stored = traderResults({ wallets: ["wallet"], history, holdings, pnl, livePnl: pnl, portfolio: traderPortfolioOf(holdings, pnl, NOW) }, held, NOW);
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
