import assert from "node:assert/strict";
import test from "node:test";

import { renderToStaticMarkup } from "react-dom/server";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { liveFigures, type LiveFigures } from "../app-home-model.ts";
import { createQuickBuys } from "../use-home-controller.ts";
import { waits } from "./board-coin.ts";
import { LiveSquare } from "./LiveSquare.tsx";

type Square = Parameters<typeof LiveSquare>[0];
const NOW = 1_800_000_000_000;
const row = {
  coin_type: "0xa::c::C", symbol: "CAT", name: "Cat", decimals: 9, venue: "blast_curve", lifecycle: "live", presale_id: null, launch_id: "0x1",
  market_cap_usd: "4331459.00", volume_usd: "240.00", price_usd: "0.0000016", curve: { lifecycle: "live", progress_bps: 1_441 }, progress_bps: 1_441,
  launched_ms: NOW - 3_600_000, last_trade_ms: NOW - 60_000, holders: 4, spark: [], links: {},
  activity: { scope: "pool", window: "24h", events: 7, buyers: 4, bought: [], sold: [], committed: [], to_ms: NOW },
} as unknown as AppHomeCoin;
const FIGURES = liveFigures(row, { nowMs: NOW });
const STOPPED: LiveFigures = { ...FIGURES, stopped: true };
const TRADING: Square["trading"] = {
  quick: { amount: "1", pay: "sui", slippageBps: 500 }, quickBuys: createQuickBuys(), tap: () => undefined,
  quickSell: () => ({ held: true, readAt: NOW, onSell: () => undefined, out: "SUI" }), balances: { sui: "9000000000", usdc: "9000000" },
  wallet: "0x1", nowMs: NOW, instead: null,
};

/** The square as it is drawn: its words, and what its two buttons do. */
function square(figures: LiveFigures, { worth = null, row: coinRow = row, ...trading }: Partial<Square["trading"]> & Partial<Pick<Square["coin"], "row" | "worth">> = {}) {
  const coin = { row: coinRow, column: "new", figures, worth, rank: {} } as unknown as Square["coin"];
  const html = renderToStaticMarkup(<LiveSquare coin={coin} h={200} hidden={false} pop={null} trading={{ ...TRADING, ...trading }} w={200} />);
  const [words = "", ...buttons] = html.split("<button");
  return {
    says: words.replace(/<[^>]*>/g, ""),
    buttons: buttons.map((button) => `${/aria-label="([^"]*)"/.exec(button)?.[1]}${button.includes('aria-disabled="true"') ? ", off" : ""}`),
  };
}

test("a coin whose own prices stopped takes no trade on either side, while the others trade on", () => {
  const waiting = ["Buy CAT: Prices are not live, off", "Sell CAT: Prices are not live, off"];
  assert.deepEqual(square(FIGURES).buttons, ["Buy 1 SUI, CAT", "Sell 25%, CAT"]);
  assert.deepEqual(square(STOPPED).buttons, waiting);
  assert.deepEqual(square(STOPPED, { wallet: null }).buttons, waiting, "nor with a wallet to find again");
  assert.equal(square(STOPPED, { instead: waits("Reading your balance") }).buttons[0], "Buy CAT: Reading your balance, off");
});

test("a graduated coin whose price was taken back takes no trade, and one on its curve always has a price", () => {
  const graduated = { ...row, venue: "bluefin", lifecycle: "migrated", tradable: true, curve: null, progress_bps: 10_000 } as unknown as AppHomeCoin;
  const buttons = (coin: AppHomeCoin, price?: null, over = {}) => square(liveFigures(coin, { nowMs: NOW, price }), { row: coin, ...over }).buttons;
  const trades = ["Buy 1 SUI, CAT", "Sell 25%, CAT"], waiting = ["Buy CAT: Prices are not live, off", "Sell CAT: Prices are not live, off"];
  assert.deepEqual(buttons(graduated), trades);
  assert.deepEqual(buttons(graduated, null), waiting);
  assert.deepEqual(buttons(graduated, null, { wallet: null }), waiting, "nor with a wallet to find again");
  assert.deepEqual(buttons({ ...graduated, market_cap_usd: null }), trades, "a price without a market cap is a price");
  assert.deepEqual(buttons({ ...row, price_usd: null, market_cap_usd: null }), trades);
});

test("the money in a curve never passes for a market cap, and what nobody knows is no figure", () => {
  assert.match(square(FIGURES, { worth: { usd: 82.16, is: "liquidity" } }).says, /CATLiq \$82$/);
  assert.match(square(FIGURES, { worth: { usd: 538.8, is: "cap" } }).says, /CAT\$539$/);
  assert.match(square(FIGURES).says, /CAT$/);
});
