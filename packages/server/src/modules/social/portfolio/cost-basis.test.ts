import assert from "node:assert/strict";
import test from "node:test";

import { NO_COST_BASIS } from "@blast/core/modules/social/contracts/portfolio.ts";
import {
  coinBasisFigures,
  coinBoughtUsd,
  coinExitFigures,
  costBasisBook,
  costBasisFiguresOf,
  presaleCallMultiple,
  UNKNOWN_BASIS,
  UNKNOWN_EXITS,
  type CoinHolding,
  type CostBasisLedger,
  type CostBasisRow,
} from "@blast/server/modules/social/portfolio/cost-basis.ts";
import type { SaleCoinHolding } from "@blast/server/modules/social/portfolio/holdings.ts";

const NOW = 1_800_000_000_000;
const SALE = `0x${"5a1e".padStart(64, "0")}`;
const OTHER = `0x${"5a1f".padStart(64, "0")}`;
/** The sale coins the two presales delivered, as the ledger names them. */
const COIN = `${SALE}::coin::S`;
const OTHER_COIN = `${OTHER}::coin::S`;
/** A bonding-curve coin: no presale at all, which is every Blast launch now. */
const CURVE = `0x${"c0".padStart(64, "0")}::coin::C`;
const A = `0x${"a".padStart(64, "0")}`;
const B = `0x${"b".padStart(64, "0")}`;

type Extra = Partial<Omit<CostBasisRow, "kind">>;
const row = (kind: CostBasisRow["kind"], extra: Extra = {}): CostBasisRow => ({
  kind, asset_id: COIN, presale_id: SALE, actor: A, quote_amount: "0", coin_amount: null, quote_refund: null, usd_value: null, ...extra,
});
const commit = (quote: string, usd: string | null, extra: Extra = {}) => row("presale_commit", { quote_amount: quote, usd_value: usd, ...extra });
const claim = (tokens: string, refund: string, extra: Extra = {}) => row("presale_claim", { coin_amount: tokens, quote_refund: refund, ...extra });
const buy = (tokens: string, usd: string | null, extra: Extra = {}) => row("trade_buy", { coin_amount: tokens, quote_amount: "1", usd_value: usd, ...extra });
const sell = (tokens: string, usd: string | null, extra: Extra = {}) => row("trade_sell", { coin_amount: tokens, quote_amount: "1", usd_value: usd, ...extra });
const ledger = (...rows: CostBasisRow[]): CostBasisLedger => ({ rows, truncated: false });
const holding = (balance: string, price: string | null = "0.0042", decimals = 9, asOfMs = NOW - 5_000): CoinHolding => ({
  balance, decimals, price: price === null ? null : { usd_price: price, as_of_ms: asOfMs },
});
const figures = (rows: CostBasisLedger, held: CoinHolding | null, presaleId = SALE) => coinBasisFigures(costBasisBook(rows), presaleId, held, NOW);

test("only a proved withdrawal can keep a proportional share of acquisition cost", () => {
  const purchase = buy("10", "100");
  const after = (kind: "pnl_transfer_out" | "pnl_unordered_balance") =>
    figures(ledger(purchase, row(kind, { coin_amount: "5" })), holding("5"), COIN);
  assert.deepEqual(after("pnl_unordered_balance"), UNKNOWN_BASIS);
  assert.equal(after("pnl_transfer_out").basis_usd, "50.00");
});

test("R3-32-AC-1: a claim alone costs the commitments' USD that bought it; the multiple is value ÷ basis", () => {
  // Committed 1,000 USDC worth $1,000 at event time; 200 refunded, so $800 bought 800,000 tokens ($0.001 each).
  const only = ledger(commit("600000000", "600"), commit("400000000", "400"), claim("800000000000000", "200000000"));
  // 800,000 at $0.0042 = $3,360: P&L $2,560, 4.2×.
  assert.deepEqual(figures(only, holding("800000000000000")), {
    basis_usd: "800.00", basis_complete: true, pnl_usd: "2560.00", pnl_multiple: "4.2000",
  });
  // No refund: the whole commitment is the basis.
  assert.deepEqual(figures(ledger(commit("250000000", "249.975"), claim("90000000000000", "0")), holding("90000000000000", "0.0021")).basis_usd, "249.98");
});

test("R3-32-AC-2: two buys average; a partial sell takes its share and leaves the per-token average unchanged", () => {
  // Claim 1,000 tokens for $100, buy 1,000 for $300 and 500 for $250: 2,500 tokens for $650, $0.26 each.
  const bought = [commit("100000000", "100"), claim("1000000000000", "0"), buy("1000000000000", "300"), buy("500000000000", "250")];
  assert.deepEqual(figures(ledger(...bought), holding("2500000000000", "0.5")), {
    // 2,500 at $0.50 = $1,250: P&L $600, 1.923076…×.
    basis_usd: "650.00", basis_complete: true, pnl_usd: "600.00", pnl_multiple: "1.9231",
  });
  // Sell 1,000 for $500: a cost of 1,000 × $0.26 = $260 leaves $390 for 1,500 tokens, still $0.26 each.
  const sold = ledger(...bought, sell("1000000000000", "500"));
  assert.deepEqual(figures(sold, holding("1500000000000", "0.5")), {
    basis_usd: "390.00", basis_complete: true, pnl_usd: "360.00", pnl_multiple: "1.9231",
  });
  const state = costBasisBook(sold).coins.get(COIN);
  assert.equal(state?.tracked, 1_500_000_000_000n);
  // $390 in 10⁻¹⁸ dollars, and the realised part kept apart: $500 − $260.
  assert.equal(state?.basis, 390n * 10n ** 18n);
  assert.equal(state?.realised, 240n * 10n ** 18n);
});

test("R3-32-AC-3: a full sell leaves a zero basis and no P&L or multiple, never infinity or zero", () => {
  const all = ledger(commit("100000000", "100"), claim("1000000000000", "0"), buy("1000000000000", "300"), sell("2000000000000", "900"));
  for (const held of [holding("0"), null]) {
    assert.deepEqual(figures(all, held), { basis_usd: "0.00", basis_complete: true, pnl_usd: null, pnl_multiple: null });
  }
  // $900 for what cost $400.
  assert.equal(costBasisBook(all).coins.get(COIN)?.realised, 500n * 10n ** 18n);
});

test("R3-32-AC-4: coins somebody sent are left out of the cost and the P&L; an unpriced buy leaves both unknown", () => {
  // Nothing in the ledger at all: the whole balance arrived by transfer, so there is no cost to measure.
  assert.deepEqual(figures(ledger(), holding("5000000000")), NO_COST_BASIS);
  // Bought 1,000 for $300 and was sent 500: the same figures as holding the 1,000 alone.
  const bought = ledger(buy("1000000000000", "300"));
  assert.deepEqual(figures(bought, holding("1500000000000", "0.6")), { basis_usd: "300.00", basis_complete: true, pnl_usd: "300.00", pnl_multiple: "2.0000" });
  assert.deepEqual(figures(bought, holding("1500000000000", "0.6")), figures(bought, holding("1000000000000", "0.6")));
  // An unpriced buy or commitment is unknown too, until everything is sold.
  const unpriced = [buy("1000000000000", "300"), buy("1000000000000", null)];
  assert.equal(figures(ledger(...unpriced), holding("2000000000000")).basis_complete, false);
  assert.equal(figures(ledger(...unpriced, sell("500000000000", "100")), holding("1500000000000")).basis_complete, false);
  assert.deepEqual(figures(ledger(...unpriced, sell("2000000000000", "100")), holding("0")), {
    basis_usd: "0.00", basis_complete: true, pnl_usd: null, pnl_multiple: null,
  });
  assert.deepEqual(figures(ledger(commit("100000000", null), claim("1000000000000", "0")), holding("1000000000000")), UNKNOWN_BASIS);
  // A claim the ledger has no commitment for (its wallet committed elsewhere).
  assert.deepEqual(figures(ledger(claim("1000000000000", "0")), holding("1000000000000")), UNKNOWN_BASIS);
  // A buy or claim that does not say how many coins came is no gift: what is held and what a sale gained are unknown.
  const sizeless = buy(null as unknown as string, "100");
  for (const rows of [[sizeless, sell("10", "50")], [buy("10", "10"), sizeless, sell("20", "200")], [claim(null as unknown as string, "0"), sell("10", "50")]]) {
    assert.equal(costBasisBook(ledger(...rows)).coins.get(COIN)?.realised, null);
  }
  assert.equal(figures(ledger(buy("10", "10"), sizeless), holding("20")).basis_complete, false);
  // Selling only tokens the ledger never saw arrive gains and loses nothing the holder bought.
  assert.equal(costBasisBook(ledger(sell("10", "1"))).coins.get(COIN)?.realised, 0n);
});

test("a stranger's coins change no figure: a sale takes the bought coins first, a transfer out the sent ones", () => {
  const state = (...rows: CostBasisRow[]) => costBasisBook(ledger(...rows)).coins.get(COIN)!;
  const sent = row("pnl_transfer_in", { coin_amount: "40" });
  const out = (atoms: string) => row("pnl_transfer_out", { coin_amount: atoms });
  const alone = state(buy("60", "60"), sell("50", "100"));
  for (const rows of [[sent, buy("60", "60"), sell("50", "100")], [buy("60", "60"), sent, sell("50", "100")], [buy("60", "60"), sent, out("40"), sell("50", "100")]]) {
    const { tracked, basis, realised, unknown } = state(...rows);
    assert.deepEqual({ tracked, basis, realised, unknown }, { tracked: alone.tracked, basis: alone.basis, realised: alone.realised, unknown: false });
  }
  // All 100 sold for $200: the 60 bought ones brought $120 of it.
  const both = state(buy("60", "60"), sent, sell("100", "200"));
  assert.deepEqual([both.tracked, both.received, both.realised, both.exits], [0n, 0n, 60n * 10n ** 18n, { sold: 100n, proceeds: 200n * 10n ** 18n }]);
  // Bought coins that leave and come back (a pool deposit, another wallet) keep their cost; more than left is a gift.
  const back = state(buy("60", "60"), out("60"), row("pnl_transfer_in", { coin_amount: "70" }));
  assert.deepEqual([back.tracked, back.basis, back.received, back.away.atoms], [60n, 60n * 10n ** 18n, 10n, 0n]);
  const unpriced = state(buy("60", null), out("60"), row("pnl_transfer_in", { coin_amount: "20" }));
  assert.deepEqual([unpriced.tracked, unpriced.unknown, unpriced.away.atoms], [20n, true, 40n]);
  // After a movement nobody can order, bought coins that come back have an unknown cost: still no gift.
  const lost = state(buy("60", "60"), out("60"), row("pnl_unordered_balance", { coin_amount: "0" }), row("pnl_transfer_in", { coin_amount: "70" }), sell("70", "90"));
  assert.equal(lost.realised, null);
});

test("coins somebody sent keep the basis incomplete for a reader that does not ask how many there are", () => {
  const held = (balance: string) => [{ coin_type: CURVE, presale_id: null, ...holding(balance, "0.6") }] as Parameters<typeof costBasisFiguresOf>[1];
  const bought = ledger(buy("1000000000000", "300", { asset_id: CURVE, presale_id: null }));
  const read = (balance: string, includeReceived?: boolean) => costBasisFiguresOf(bought, held(balance), NOW, { includeReceived })(CURVE);
  const alone = read("1000000000000");
  assert.equal(alone.pnl_usd, "300.00");
  assert.deepEqual(read("1500000000000"), { ...UNKNOWN_BASIS, basis_usd: "300.00" });
  assert.deepEqual(read("1500000000000", true), { ...alone, received_atoms: "500000000000" });
  assert.deepEqual(read("1000000000000", true), { ...alone, received_atoms: "0" });
});

test("a holder reward joins the holding at no cost", () => {
  const rows = [buy("1000000000000", "300"), row("reward_paid", { coin_amount: "200000000000" })];
  assert.deepEqual(figures(ledger(...rows), holding("1200000000000", "0.5")), { basis_usd: "300.00", basis_complete: true, pnl_usd: "300.00", pnl_multiple: "2.0000" });
  assert.equal(coinBoughtUsd(costBasisBook(ledger(...rows)), SALE), "300.00");
});

test("R3-32-AC-6: atom amounts and prices chosen to break a float give the exact answer", () => {
  // $0.1 + $0.2 for 3 tokens at $0.100005: exactly 1.00005×, half up to 1.0001. In floats 0.1 + 0.2 ≠ 0.3.
  const float = (3 * 0.100005) / (0.1 + 0.2);
  assert.equal(float.toFixed(4), "1.0000");
  assert.deepEqual(figures(ledger(buy("1000000", "0.1"), buy("2000000", "0.2")), holding("3000000", "0.100005", 6)), {
    basis_usd: "0.30", basis_complete: true, pnl_usd: "0.00", pnl_multiple: "1.0001",
  });
  // u64::MAX atoms, beyond any float's integers, at a sub-cent price: 18,446.744073709551615 → $18,446.74.
  const max = "18446744073709551615";
  assert.notEqual(String(Number(max)), max);
  assert.deepEqual(figures(ledger(buy(max, "9223.372036854775807")), holding(max, "0.000001")), {
    // Exactly 2.000000000000000000108…×.
    basis_usd: "9223.37", basis_complete: true, pnl_usd: "9223.37", pnl_multiple: "2.0000",
  });
  // A third of a basis, 18 places, and back: the sell's share is rounded once, half up at 10⁻¹⁸.
  const thirds = costBasisBook(ledger(buy("3", "1"), sell("1", "1"))).coins.get(COIN);
  assert.equal(thirds?.basis, 666_666_666_666_666_667n);
  assert.equal(thirds?.realised, 1n * 10n ** 18n - 333_333_333_333_333_333n);
});

test("selling a large holding leaves its last atom and dollar of basis intact", () => {
  const rows = ledger(
    buy("9007199254740993", "9007199254740993"),
    sell("9007199254740992", "9007199254740992"),
  );
  assert.deepEqual(figures(rows, holding("1", "1", 0)), {
    basis_usd: "1.00",
    basis_complete: true,
    pnl_usd: "0.00",
    pnl_multiple: "1.0000",
  });
  assert.equal(costBasisBook(rows).coins.get(COIN)?.tracked, 1n);
});

test("displayed P&L subtracts displayed cents while the multiple keeps sub-cent precision", () => {
  for (const [price, expected] of [
    ["0.004999999999999999", "0.00"],
    ["0.005", "0.01"],
    ["0.005000000000000001", "0.01"],
  ] as const) {
    assert.deepEqual(
      figures(ledger(buy("1", "0.0001")), holding("1", price, 0)),
      {
        basis_usd: "0.00",
        basis_complete: true,
        pnl_usd: expected,
        pnl_multiple: "50.0000",
      },
    );
  }
});

test("R3-32: a zero basis, a coin with no price and tokens that left without a trade", () => {
  // A buy priced at $0: a known zero basis, so no P&L or multiple.
  assert.deepEqual(figures(ledger(buy("1000000000000", "0")), holding("1000000000000")), {
    basis_usd: "0.00", basis_complete: true, pnl_usd: null, pnl_multiple: null,
  });
  const bought = ledger(buy("1000000000000", "300"));
  // No price, or one older than 120 s: the basis, and no P&L.
  for (const held of [holding("1000000000000", null), holding("1000000000000", "0.5", 9, NOW - 121_000)]) {
    assert.deepEqual(figures(bought, held), { basis_usd: "300.00", basis_complete: true, pnl_usd: null, pnl_multiple: null });
  }
  // A loss is signed.
  assert.deepEqual(figures(bought, holding("1000000000000", "0.21")), {
    basis_usd: "300.00", basis_complete: true, pnl_usd: "-90.00", pnl_multiple: "0.7000",
  });
  // Holds 400 of the 1,000 (600 transferred out): they leave at the average, $0.30 each.
  assert.deepEqual(figures(bought, holding("400000000000", "0.5")), {
    basis_usd: "120.00", basis_complete: true, pnl_usd: "80.00", pnl_multiple: "1.6667",
  });
  // A cancelled sale's claim refunds everything and acquires nothing; never held, no basis.
  assert.deepEqual(figures(ledger(commit("100000000", "100"), claim("0", "100000000")), null), NO_COST_BASIS);
  assert.deepEqual(figures(ledger(commit("100000000", "100")), holding("0")), NO_COST_BASIS);
});

test("R3-32: the account's wallets are one holding, coins are kept apart, and a ledger cut short knows nothing", () => {
  // Wallet A claims and moves the tokens to wallet B, which sells half: the move is not a disposal.
  const moved = ledger(
    commit("100000000", "100"), claim("1000000000000", "0"), sell("500000000000", "80", { actor: B }),
    buy("10", "5", { asset_id: OTHER_COIN, presale_id: OTHER }),
  );
  assert.deepEqual(figures(moved, holding("500000000000", "0.5")), {
    basis_usd: "50.00", basis_complete: true, pnl_usd: "200.00", pnl_multiple: "5.0000",
  });
  assert.equal(figures(moved, holding("10", "1", 0), OTHER).basis_usd, "5.00");
  // A claim prices each wallet's own commitments: A's $100 with $50 back, B's $90 unpriced.
  const two = costBasisBook(ledger(
    commit("100000000", "100"), commit("90000000", null, { actor: B }),
    claim("500000000000", "50000000"), claim("400000000000", "10000000", { actor: B }),
  ));
  assert.deepEqual(two.presales.get(SALE), { presale_id: SALE, tokens: 900_000_000_000n, basis: 50n * 10n ** 18n, unknown: true });
  assert.deepEqual(coinBasisFigures({ ...costBasisBook(moved), truncated: true }, SALE, holding("500000000000"), NOW), UNKNOWN_BASIS);
});

test("R3-32-AC-5 (OA-9): a call's multiple is this basis restricted to the presale acquisition", () => {
  const only = ledger(commit("1000000000", "1000"), claim("800000000000000", "200000000"));
  const price = { usd_price: "0.0042", as_of_ms: NOW - 5_000 };
  const call = presaleCallMultiple(costBasisBook(only).presales.get(SALE), 9, price, NOW);
  assert.equal(call, "4.2000");
  assert.equal(call, figures(only, holding("800000000000000")).pnl_multiple);
  // After a buy the coin's own multiple moves, and the call's stays the presale's.
  const more = ledger(...only.rows, buy("800000000000000", "6720"));
  assert.equal(presaleCallMultiple(costBasisBook(more).presales.get(SALE), 9, price, NOW), "4.2000");
  // 1,600,000 at $0.0042 = $6,720 over $800 + $6,720.
  assert.equal(figures(more, holding("1600000000000000")).pnl_multiple, "0.8936");
  // No claim, an unknown cost or no fresh price: no multiple.
  assert.equal(presaleCallMultiple(costBasisBook(ledger(commit("1000000000", "1000"))).presales.get(SALE), 9, price, NOW), null);
  assert.equal(presaleCallMultiple(costBasisBook(ledger(claim("1", "0"))).presales.get(SALE), 9, price, NOW), null);
  assert.equal(presaleCallMultiple(costBasisBook(only).presales.get(SALE), 9, { ...price, as_of_ms: NOW - 121_000 }, NOW), null);
});

test("R3-32: costBasisFiguresOf answers every coin from the ledger and the holdings, unknown when either is missing", () => {
  const sale = (presaleId: string, balance: string): SaleCoinHolding => ({
    presale_id: presaleId, coin_type: `${presaleId}::coin::S`, symbol: "S", decimals: 9, balance, price: { usd_price: "0.5", as_of_ms: NOW },
  });
  const book = ledger(buy("1000000000000", "300"));
  const of = costBasisFiguresOf(book, [sale(SALE, "1000000000000")], NOW);
  const expected = { basis_usd: "300.00", basis_complete: true, pnl_usd: "200.00", pnl_multiple: "1.6667" };
  // A position asks by its presale, a portfolio coin by its coin type: one answer either way.
  assert.deepEqual(of(SALE), expected);
  assert.deepEqual(of(COIN), expected);
  assert.equal(of(SALE), of(SALE));
  assert.deepEqual(of(OTHER), NO_COST_BASIS);
  assert.deepEqual(costBasisFiguresOf(null, [sale(SALE, "1")], NOW)(SALE), UNKNOWN_BASIS);
  assert.deepEqual(costBasisFiguresOf(book, null, NOW)(SALE), UNKNOWN_BASIS);
});

test("R3-32: a position asked by its presale finds the coin's basis when only untagged trades of the coin are in the ledger", () => {
  const held = [{ coin_type: COIN, presale_id: SALE, balance: "1000000000000", decimals: 9, price: { usd_price: "0.5", as_of_ms: NOW } }];
  const untagged = ledger(buy("1000000000000", "300", { presale_id: null }));
  const of = costBasisFiguresOf(untagged, held, NOW);
  assert.deepEqual(of(SALE), { basis_usd: "300.00", basis_complete: true, pnl_usd: "200.00", pnl_multiple: "1.6667" });
  assert.deepEqual(of(SALE), of(COIN));
  // An incomplete untagged row withholds the position's figures as it does the coin's.
  const incomplete = ledger(buy("1000000000000", "300", { presale_id: null, accounting_complete: false }));
  assert.deepEqual(costBasisFiguresOf(incomplete, held, NOW)(SALE), UNKNOWN_BASIS);
});

test("missing synthetic classification is reported per asset only when the ledger and holdings are complete", () => {
  const unknown = buy("1", "3", { accounting_complete: null });
  const classified = sell("1", "3", { accounting_complete: false });
  for (const rows of [[unknown, classified], [classified, unknown]]) {
    const all = ledger(...rows);
    const of = costBasisFiguresOf(all, [], NOW, { includeUnavailableReason: true });
    assert.deepEqual(of(COIN), { ...UNKNOWN_BASIS, basis_unavailable_reason: "missing_trade_classification" });
    assert.deepEqual(of(SALE), of(COIN));
    assert.deepEqual(of(OTHER), NO_COST_BASIS);
    assert.deepEqual(costBasisFiguresOf(all, [], NOW)(SALE), UNKNOWN_BASIS);
    assert.deepEqual(costBasisFiguresOf({ ...all, truncated: true }, [], NOW, { includeUnavailableReason: true })(SALE), UNKNOWN_BASIS);
    assert.deepEqual(costBasisFiguresOf(all, null, NOW, { includeUnavailableReason: true })(SALE), UNKNOWN_BASIS);
  }
});

test("R3-32: a bonding-curve coin has a basis too: the ledger keys it by the coin, with no presale anywhere", () => {
  const curveBuy = (tokens: string, usd: string) => buy(tokens, usd, { asset_id: CURVE, presale_id: null });
  const bought = ledger(curveBuy("1000000000000", "200"), curveBuy("1000000000000", "400"));
  // 2,000 tokens for $600 ($0.30 each), worth $1,000 at $0.50: +$400, 1.6667×.
  assert.deepEqual(figures(bought, holding("2000000000000", "0.5"), CURVE), {
    basis_usd: "600.00", basis_complete: true, pnl_usd: "400.00", pnl_multiple: "1.6667",
  });
  // The book holds it under the coin, and a sell takes its share as any other coin's does.
  const sold = ledger(...bought.rows, sell("1000000000000", "500", { asset_id: CURVE, presale_id: null }));
  assert.equal(costBasisBook(sold).coins.get(CURVE)?.basis, 300n * 10n ** 18n);
  assert.equal(costBasisBook(sold).presales.size, 0);
  // The portfolio asks by the coin type of a holding that has no presale.
  const held = { coin_type: CURVE, presale_id: null, balance: "2000000000000", decimals: 9, price: { usd_price: "0.5", as_of_ms: NOW } };
  assert.deepEqual(costBasisFiguresOf(bought, [held], NOW)(CURVE), {
    basis_usd: "600.00", basis_complete: true, pnl_usd: "400.00", pnl_multiple: "1.6667",
  });
  // A coin of another launch stays apart, and an unheld curve coin reads as no basis, not a wrong one.
  assert.deepEqual(figures(bought, holding("0"), COIN), NO_COST_BASIS);
});

test("exits: every sale's tokens and dollars, known apart from what the tokens cost, unknown once one sale is", () => {
  const exits = (...rows: CostBasisRow[]) => coinExitFigures(costBasisBook(ledger(...rows)), SALE);
  const bought = buy("1000", "100");
  assert.deepEqual(exits(bought, sell("300", "60.004"), sell("100", "40.004")), { sold_atoms: "400", proceeds_usd: "100.01" }, "summed exactly, rounded once");
  // A sell-out, a buy back and another sale: every sale counts, not only those of the tokens held now.
  assert.deepEqual(exits(bought, sell("1000", "150"), buy("10", "2"), sell("5", "3")), { sold_atoms: "1005", proceeds_usd: "153.00" });
  // Never sold is a known zero, with a history or without one.
  const never = { sold_atoms: "0", proceeds_usd: "0.00" };
  assert.deepEqual(exits(bought), never);
  assert.deepEqual(exits(), never);
  // Tokens nobody bought realise nothing; what they sold for still counts here.
  const transferredIn = costBasisBook(ledger(sell("10", "7")));
  assert.equal(transferredIn.coins.get(COIN)?.realised, 0n);
  assert.deepEqual(coinExitFigures(transferredIn, SALE), { sold_atoms: "10", proceeds_usd: "7.00" });
  assert.deepEqual(exits(buy("10", null), sell("10", "7")), { sold_atoms: "10", proceeds_usd: "7.00" });
  // One unpriced sale, whichever comes first, leaves the whole unknown: never a low total.
  assert.deepEqual(exits(bought, sell("300", "60"), sell("100", null)), UNKNOWN_EXITS);
  assert.deepEqual(exits(bought, sell("100", null), sell("300", "60")), UNKNOWN_EXITS);
  const unknownAmount = costBasisBook(ledger(bought, row("trade_sell", { usd_value: "60" })));
  assert.deepEqual(coinExitFigures(unknownAmount, SALE), UNKNOWN_EXITS, "a sale of an unknown amount");
  assert.equal(unknownAmount.coins.get(COIN)?.realised, null);
  assert.deepEqual(exits(bought, sell("300", "60"), row("trade_unresolved")), UNKNOWN_EXITS, "it may have been a sale");
  assert.deepEqual(exits(bought, sell("0", null)), never, "a sale of nothing is no sale");
  // No ledger, or one cut short.
  assert.deepEqual(coinExitFigures(null, SALE), UNKNOWN_EXITS);
  assert.deepEqual(coinExitFigures({ ...costBasisBook(ledger(bought)), truncated: true }, SALE), UNKNOWN_EXITS);
});

test("bought dollars sum every priced claim and buy, and are unknown once any acquisition is", () => {
  const bought = (...rows: CostBasisRow[]) => coinBoughtUsd(costBasisBook(ledger(...rows)), SALE);
  // $40 committed, a quarter refunded: the claim cost $30. Then $12.345 of buys, and a sale that changes nothing.
  assert.equal(bought(commit("400", "40"), claim("1000", "100"), buy("10", "12.345"), sell("5", "9")), "42.35");
  assert.equal(bought(), "0.00", "never bought");
  assert.equal(bought(row("pnl_transfer_in", { coin_amount: "10" })), "0.00", "a transfer in was not bought");
  assert.equal(bought(buy("10", "1"), buy("10", null)), null, "an unpriced buy");
  assert.equal(bought(commit("400", null), claim("1000", "0")), null, "an unpriced commitment");
  assert.equal(bought(buy("10", "1"), row("trade_unresolved")), null, "an unresolved trade may have been a buy");
  assert.equal(bought(buy("10", "1"), buy(null as unknown as string, "5")), null, "a buy of unknown size still spent money");
  assert.equal(bought(row("presale_claim", { coin_amount: null, quote_refund: "0" })), null, "a claim that names no tokens");
  assert.equal(bought(commit("400", "40"), claim("0", "400")), "0.00", "a refund-only claim delivered nothing");
  assert.equal(coinBoughtUsd(null, SALE), null);
  assert.equal(coinBoughtUsd(costBasisBook({ rows: [buy("10", "1")], truncated: true }), SALE), null, "a cut history");
});

test("the exact cost is sent only when asked, and only for a complete basis", () => {
  // 6,396.63 tokens bought for 17.357 cents: the cents say $0.17, which would read as +3% instead of +0.9%.
  const held = [{ coin_type: CURVE, presale_id: null, ...holding("6396628077092", "0.000027384") }] as Parameters<typeof costBasisFiguresOf>[1];
  const read = (usd: string | null, exact: boolean, extra: CostBasisRow[] = []) =>
    costBasisFiguresOf(ledger(buy("6396628077092", usd, { asset_id: CURVE, presale_id: null }), ...extra), held, NOW, { includeExactBasis: exact })(CURVE);
  const exact = read("0.17357", true);
  assert.equal(exact.basis_usd, "0.17");
  assert.equal(exact.basis_usd_exact, "0.17357");
  assert.equal(exact.pnl_multiple, "1.0092");
  assert.equal("basis_usd_exact" in read("0.17357", false), false);
  // Under half a cent the cents say nothing was paid; the exact figure still says what was.
  assert.deepEqual([read("0.0012", true).basis_usd, read("0.0012", true).basis_usd_exact], ["0.00", "0.0012"]);
  // Nothing paid is a known zero; an unpriced buy is not a cost at all.
  assert.deepEqual(read("0", true), { basis_usd: "0.00", basis_usd_exact: "0", basis_complete: true, pnl_usd: null, pnl_multiple: null });
  assert.deepEqual(read(null, true), UNKNOWN_BASIS);
  // Part of the cost is known: the read says so in cents, and gives no exact figure to take a percent from.
  const part = read("0.17357", true, [buy("1000000000", null, { asset_id: CURVE, presale_id: null })]);
  assert.deepEqual(part, { ...UNKNOWN_BASIS, basis_usd: "0.17" });
});
