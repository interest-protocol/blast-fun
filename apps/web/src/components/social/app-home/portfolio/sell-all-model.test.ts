import assert from "node:assert/strict";
import test from "node:test";

import type { PortfolioCoin } from "@blast/core/modules/social/contracts/portfolio.ts";
import { listedType } from "../../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";

import { saleDollars, sellAllCoins, sellAllFigure, sellAllGroups, sellAllPicks, sellAllPlaces, sellAllRow, sellAllTotals, tickedFirst, type SellAllCoin, type SellAllEstimate } from "./sell-all-model.ts";

const MEME = `0x${"5".repeat(64)}::meme::MEME`;
const RUG = `0x${"6".repeat(64)}::rug::RUG`;

const held = (coin_type: string, value_usd: string | null, balance = "1000") => ({
  coin_type, symbol: coin_type.split("::")[2]!, name: null, decimals: 2, balance, value_usd, value_usd_exact: null, icon_url: null, presale_id: null,
}) as unknown as PortfolioCoin;
const coinsOf = (...coins: readonly PortfolioCoin[]) => sellAllCoins(coins, ({ balance }) => balance);
const priced = (out: bigint, impactBps: number | null = 0, share: number | null = 1): SellAllEstimate => ({ status: "priced", out, minOut: out - 1n, impactBps, share });
const words = (coins: readonly SellAllCoin[], estimate: SellAllEstimate | undefined) => coins.map((coin) => sellAllRow(coin, { estimate })).map(({ picked, note }) => [picked, note]);

test("memes are ticked; cash is not listed; dollars and bitcoin stay unless the trader ticks them", () => {
  const coins = coinsOf(held(listedType("SUI"), "50"), held(listedType("USDC"), "50"), held(MEME, "40"), held(listedType("LEAF"), "30"), held(listedType("BUCK"), "20"), held(listedType("vaultBTC"), "10"));
  assert.deepEqual(words(coins, priced(100n)), [[true, undefined], [true, undefined], [false, "Already dollars"], [false, "Bitcoin"]]);
  assert.equal(sellAllRow(coins[2]!, { estimate: priced(100n), pick: true }).picked, true);
});

test("a coin keeps the check it wears in the wallet: our list's, or the team's on a coin launched here", () => {
  const coins = coinsOf(held(listedType("BELL"), "30"), { ...held(MEME, "40"), verified_team: true }, held(RUG, "5"));
  assert.deepEqual(coins.map(({ verified, verifiedCommunity }) => [verified, verifiedCommunity]), [[false, true], [true, undefined], [false, undefined]]);
});

test("a wallet with nothing to sell shows no button", () => {
  assert.equal(coinsOf(held(listedType("SUI"), "50"), held(listedType("BUCK"), "20")).some(tickedFirst), false);
  assert.equal(coinsOf(held(MEME, "0.05")).some(tickedFirst), true, "clearing dust is what the button is for");
  assert.equal(coinsOf(held(MEME, "40")).some(tickedFirst), true);
});

test("the button says what the sale pays, not what the coins are worth, and nothing until every ticked price is in", () => {
  // Worth $40 and $5,000: MEME sells for 38.90 USDC, nothing buys RUG, BUCK stays.
  const coins = coinsOf(held(MEME, "40"), held(RUG, "5000"), held(listedType("BUCK"), "20"));
  const meme = [MEME, priced(38_900_000n, 0, 38.9 / 40)] as const;
  const figure = (estimates: ReadonlyMap<string, SellAllEstimate>, payoutUsd: number | null = 1) => sellAllFigure({ coins, estimates, payout: "usdc", payoutUsd });
  assert.equal(figure(new Map([meme])), null, "RUG is still being read");
  assert.equal(figure(new Map([meme, [RUG, { status: "none" }]])), "~$38");
  assert.equal(figure(new Map([meme, [RUG, priced(900_000_000n, 8_200)]])), "~$38", "a coin that loses 82% is not ticked, so it is not promised");
  assert.equal(figure(new Map([[MEME, priced(38_900_000n, 0, null)], [RUG, { status: "none" }]]), null), null, "no rate, no dollars");
});

test("between two asks the button's figure follows the coin's live price", () => {
  // Asked at $40, the sale paid 95% of it: 38 USDC. The coin has since fallen to $20.
  const estimates = new Map([[MEME, priced(38_000_000n, 0, 0.95)]]);
  assert.equal(sellAllFigure({ coins: coinsOf(held(MEME, "20")), estimates, payout: "usdc", payoutUsd: 1 }), "~$19");
});

test("under a dollar the sale says its cents, rounded down as every figure of it", () => {
  assert.deepEqual([null, 0, 0.004, 0.009, 0.01, 0.29, 0.918, 0.996, 1, 38.9, 1_020.5].map(saleDollars), [null, null, "<$0.01", "<$0.01", "~$0.01", "~$0.29", "~$0.91", "~$0.99", "~$1", "~$38", "~$1,020"]);
  const estimates = new Map([[MEME, priced(140_000n, 0, 0.14 / 0.15)]]);
  assert.equal(sellAllFigure({ coins: coinsOf(held(MEME, "0.15")), estimates, payout: "usdc", payoutUsd: 1 }), "~$0.14");
});

test("the button never says less than its list: with no price for a coin that has a worth, it says nothing", () => {
  // The browser found no route. The list asks our server, which may sell RUG for $45.
  const estimates = new Map<string, SellAllEstimate>([[MEME, priced(38_900_000n, 0, 38.9 / 40)], [RUG, { status: "unread", serverMay: true }]]);
  const figure = (rug: string | null) => sellAllFigure({ coins: coinsOf(held(MEME, "40"), held(RUG, rug)), estimates, payout: "usdc", payoutUsd: 1 });
  assert.equal(figure("45"), null);
  assert.equal(figure(null), "~$38", "a coin nobody prices, as most coins sent to a wallet unasked, does not take the figure away");
  assert.equal(figure("0.05"), "~$38", "nor do a few cents of dust, which the button does not ask for");
  assert.equal(figure("0.09"), "~$38");
  assert.equal(sellAllFigure({ coins: coinsOf(held(MEME, "1"), held(RUG, "0.09")), estimates: new Map([[MEME, priced(1_000_000n)]]), payout: "usdc", payoutUsd: 1 }), null, "dust that the list would add to the figure takes it away");
});

test("a coin that cannot be sold has no tick and says why; one that loses over 10%, or an unknown part, waits for the trader", () => {
  const [meme] = coinsOf(held(MEME, "40"));
  assert.deepEqual(words([meme!], { status: "none" }), [[null, "No market"]]);
  assert.deepEqual(words([meme!], { status: "unread" }), [[null, "No price"]]);
  assert.equal(sellAllRow(meme!, { estimate: priced(100n, 1_000) }).picked, true);
  assert.equal(sellAllRow(meme!, { estimate: priced(100n, 1_001) }).picked, false);
  assert.deepEqual(words([meme!], priced(100n, 0, null)), [[false, "Value unknown"]], "a small price impact says nothing of its worth");
  assert.deepEqual(words([meme!], undefined), [[true, undefined]], "ticked while its price is read");
});

test("dust sells at any loss; what pays less than the smallest amount there is stays, and says so", () => {
  const dust = coinsOf(held(RUG, "0.05"));
  assert.deepEqual(words(dust, undefined), [[true, undefined]]);
  assert.deepEqual(words(dust, priced(100n, 6_000)), [[true, undefined]]);
  const paysHalf: SellAllEstimate = { status: "priced", out: 100n, minOut: 99n, impactBps: 0, share: 1, dustUsd: 0.05 };
  assert.deepEqual([words(dust, paysHalf)[0]![0], words(coinsOf(held(RUG, "0.15")), paysHalf)[0]![0]], [true, false], "worth more since, it sells at that old price only if the trader says so");
  assert.deepEqual(words(dust, { status: "none", small: true }), [[null, "Too small"]]);
  assert.deepEqual(words(dust, { status: "none" }), [[null, "No market"]]);
  assert.deepEqual(words(dust, priced(100n, null, null)), [[true, undefined]]);
  assert.deepEqual(words(coinsOf(held(RUG, "5")), priced(100n, 0, null)), [[false, "Value unknown"]], "priced without a rate while it was dust, and worth more by now");
});

test("only a coin that says its value is unknown is one the trader can tick with the others like it", () => {
  const coins = coinsOf(held(MEME, null), held(RUG, "40"), held(listedType("BUCK"), null));
  const estimate = priced(100n, 0, null);
  assert.deepEqual(coins.map((coin) => sellAllRow(coin, { estimate }).unknown), [true, true, undefined], "a coin that stays for what it is does not count");
  const [none] = coins;
  assert.deepEqual([sellAllRow(none!, { estimate, pick: true }).picked, sellAllRow(none!, { estimate, pick: true }).unknown], [true, true], "ticked, it still counts, so the same press clears it");
  assert.equal(sellAllRow(none!, { estimate, refused: "price_moved" }).unknown, undefined);
  assert.equal(sellAllRow(none!, { estimate: { status: "none" } }).unknown, undefined);
});

test("a coin the last sale kept loses its tick and says why, until the trader ticks it again", () => {
  const [meme] = coinsOf(held(MEME, "40"));
  const estimate = priced(100n);
  const kept = sellAllRow(meme!, { estimate, refused: "price_moved" });
  assert.deepEqual([kept.picked, kept.note], [false, "Price moved"]);
  assert.equal(sellAllRow(meme!, { estimate, refused: "price_moved", pick: true }).picked, true);
  assert.equal(sellAllRow(meme!, { estimate, refused: "no_market", pick: true }).picked, null, "nothing on the page can change that");
});

test("rows keep their places when prices move, and only ticked coins with a price are sold", () => {
  const coins = coinsOf(held(MEME, "40"), held(RUG, "30"), held(listedType("LEAF"), "20"));
  const [meme, rug, leaf] = coins;
  const order = sellAllGroups([sellAllRow(meme!, { estimate: priced(100n) }), sellAllRow(rug!, { estimate: priced(50n, 2_000) })]);
  // MEME falls and RUG recovers after the list was drawn; LEAF arrives late.
  const rows = [
    sellAllRow(meme!, { estimate: priced(60n, 2_000), sold: true }),
    sellAllRow(rug!, { estimate: priced(90n), sold: false }),
    sellAllRow(leaf!, { estimate: priced(20n) }),
  ];
  const places = sellAllPlaces(rows, order);
  assert.deepEqual([places.sold, places.kept].map((list) => list.map(({ coin, picked }) => [coin.symbol, picked])), [[["MEME", false], ["LEAF", true]], [["RUG", false]]]);
  assert.deepEqual(sellAllTotals(sellAllPicks([...rows, sellAllRow(meme!, { estimate: undefined })])), { out: 20n, minOut: 19n });
});

test("a coin partly sold elsewhere offers what is left, at its share of the value", () => {
  const [coin] = sellAllCoins([held(MEME, "40")], () => "250");
  assert.deepEqual([coin?.atoms, coin?.balance, coin?.usd], ["250", "1000", 10]);
  assert.deepEqual(sellAllCoins([held(MEME, "40")], () => "0"), []);
});
