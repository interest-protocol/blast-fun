import assert from "node:assert/strict";
import test from "node:test";

import { addProtocolAllocation } from "@interest-protocol/blast-sdk/launchpad";
import { deriveLaunchEconomics } from "@interest-protocol/blast-sdk/launchpad";
import { memeAtomicSupply } from "@interest-protocol/blast-sdk/launchpad/template";

import { launchDraftSchema } from "../contracts/launch.ts";
import { createQuotes, CREATE_QUOTE_TYPE, CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import {
  blankLaunchDraft,
  launchMaxAmount,
  LAUNCH_CURVE_SHAPE,
  launchDefaultAmounts,
  launchFigures,
  launchArguments,
  launchIssues,
  launchSplit,
  LAUNCH_DEAD_ADDRESS,
  launchRecipientLimit,
  LaunchDraftShapeError,
  parseStoredLaunchDraft,
  parseLaunchDraft,
  toAtomic,
  type LaunchDraft,
  type LaunchRules,
} from "./model.ts";
import { listedType } from "../../../../test/fixtures/modules/social/listed-coins.ts";

/** The mainnet LaunchConfig, RuntimeConfig and LpFeePolicy as read on 2026-10-29. */
const RULES: LaunchRules = {
  meme_decimals: [6, 9],
  quote_fee_bps: 100,
  meme_fee_bps: 50,
  protocol_meme_bps: 250,
  protocol_quote_bps: 150,
  creation_fee: "0",
  protocol_fee_share_bps: 6_500,
  pool_fee_meme_bps: 5_000,
  pool_fee_quote_bps: 1_500,
  quotes: [CREATE_SUI_QUOTE_TYPE],
  cetus_tiers: { [CREATE_SUI_QUOTE_TYPE]: [[200, 10_000], [60, 2_500]] },
  bluefin_options: { status: "ready", min_tick: -443_636, max_tick: 443_636 },
};
const LOGO = "https://assets.blast.fun/create-logos/pip.webp";

/** The page's default amounts for SUI at $0.63 (2026-12-03): 4,800 / 1,694. */
const SUI_AMOUNTS = launchDefaultAmounts(CREATE_SUI_QUOTE_TYPE, 0.63)!;

function finished(change: Partial<LaunchDraft> = {}): LaunchDraft {
  return { ...blankLaunchDraft(CREATE_SUI_QUOTE_TYPE), ...SUI_AMOUNTS, name: "Pip", symbol: "PIP", ...change };
}

/** Curve-terminal and DEX-opening valuations, as the SDK derives them from the plan the draft builds. */
function valuations(draft: LaunchDraft, rules = RULES) {
  const args = launchArguments(draft, rules);
  const economics = deriveLaunchEconomics({
    atomicSupply: memeAtomicSupply(draft.decimals),
    allocationPlan: addProtocolAllocation(args.allocationPlan, { memeBps: BigInt(RULES.protocol_meme_bps), quoteBps: BigInt(RULES.protocol_quote_bps) }),
    virtualQuote: args.virtualQuote,
    graduationTarget: args.graduationTarget,
  });
  return { curve: Number(economics.curveTerminalValuation), dex: Number(economics.dexOpeningValuation) };
}

test("the default draft is complete once named, and its pool opens at the curve's last price", () => {
  const draft = finished();
  assert.deepEqual(launchIssues(draft, { rules: RULES, logoUrl: LOGO }), []);
  const { curve, dex } = valuations(draft);
  assert.ok(Math.abs(dex - curve) / curve < 0.001, `pool opens ${(((dex - curve) / curve) * 100).toFixed(3)}% from the curve`);
});

test("the default split is the largest curve share whose pool opens at the curve's last price under the rules", () => {
  // Constant product with virtual quote V: the curve ends at (V + T)^2 / (V * curve) per token; the pool opens at
  // (1 - Blast's raise share) * T / pool. Equal prices: pool / curve = (1 - q) * V * T / (V + T)^2.
  const { virtual: v, raise: t } = LAUNCH_CURVE_SHAPE;
  const ratio = (1 - RULES.protocol_quote_bps / 10_000) * (v * t) / (v + t) ** 2;
  const available = 10_000 - RULES.protocol_meme_bps;
  const curve = Math.round(available / (1 + ratio));
  const blank = blankLaunchDraft(CREATE_SUI_QUOTE_TYPE);
  assert.deepEqual([blank.curve_bps, blank.pool_bps], [curve, available - curve]);
  assert.equal(Math.round(((v + t) / v) ** 2 * 10) / 10, 14.7, "the price climbs 14.7 times on the curve, about $1K to $15K of market cap");
});

test("each raise coin opens near $1,020 of market cap at its live price and graduates at $15K, never past four places", () => {
  const rules: LaunchRules = {
    ...RULES,
    quotes: [CREATE_SUI_QUOTE_TYPE, CREATE_QUOTE_TYPE, listedType("vaultBTC")],
    cetus_tiers: { [CREATE_SUI_QUOTE_TYPE]: [[200, 10_000]], [CREATE_QUOTE_TYPE]: [[200, 10_000]], [listedType("vaultBTC")]: [[200, 10_000]] },
  };
  const cases = [
    [CREATE_SUI_QUOTE_TYPE, 0.566, { virtual_quote: 1_881, graduation_target: 5_330 }],
    [CREATE_QUOTE_TYPE, 1, { virtual_quote: 1_066, graduation_target: 3_020 }],
    [listedType("vaultBTC"), 56_600, { virtual_quote: 0.0188, graduation_target: 0.0533 }],
    [CREATE_SUI_QUOTE_TYPE, 2.4, { virtual_quote: 444.7, graduation_target: 1_260 }],
  ] as const;
  for (const [quote, usd, expected] of cases) {
    const amounts = launchDefaultAmounts(quote, usd);
    assert.deepEqual(amounts, expected, `${quote} at $${usd}`);
    const draft = finished({ quote_type: quote, ...amounts });
    assert.deepEqual(parseLaunchDraft(JSON.parse(JSON.stringify(draft))), draft, "a saved draft keeps the amounts");
    assert.deepEqual(launchIssues(draft, { rules, logoUrl: LOGO }), []);
    const { curve, dex } = valuations(draft, rules);
    assert.ok(Math.abs(dex - curve) / curve < 0.001, `${quote}: pool opens ${(((dex - curve) / curve) * 100).toFixed(3)}% from the curve`);
    const figures = launchFigures(draft, rules)!;
    for (const [cap, want] of [[figures.opening, 1_022], [figures.terminal, 15_020], [figures.pool, 15_020]] as const) {
      assert.ok(Math.abs(cap * usd / want - 1) < 0.01, `${quote}: $${cap * usd}, not about $${want}`);
    }
  }
  assert.equal(launchDefaultAmounts(CREATE_SUI_QUOTE_TYPE, 0), null, "no price, no amounts");
});

test("a supplied creator X recipient must resolve to a nonempty handle before publishing", () => {
  const options = { rules: RULES, logoUrl: LOGO };
  const issue = { section: "fees", path: "creator_x_handle", message: "Enter a valid X handle" };
  const incomplete = parseLaunchDraft(finished({ creator_x_handle: "@" }));
  assert.deepEqual(launchIssues(incomplete, options), [issue]);

  const malformed = parseLaunchDraft(finished({ creator_x_handle: "@@Mira" }));
  assert.deepEqual(launchIssues(parseStoredLaunchDraft(malformed, RULES), options), [issue]);

  assert.deepEqual(parseLaunchDraft(finished({ creator_x_handle: "  " })), finished());
  assert.equal(parseLaunchDraft(finished({ creator_x_handle: " @Mira " })).creator_x_handle, "Mira");
});

test("the creator fee field keeps the wallet default, valid overrides and invalid input distinct", () => {
  const issues = (input: string) => launchIssues(parseLaunchDraft(finished({ creator_fee_recipient: input })), { rules: RULES, logoUrl: "logo" })
    .filter(({ section }) => section === "fees");
  const wallet = `0x${"1".repeat(64)}`;
  for (const input of ["", "  ", wallet, "@Mira"]) assert.deepEqual(issues(input), [], input);
  for (const input of [wallet + "1", "0x123", `0x${"0".repeat(64)}`, "@", "@@Mira", "https://x.com/Mira"]) {
    assert.equal(issues(input)[0]?.path, "creator_fee_recipient", input);
  }
  assert.equal(parseLaunchDraft(finished({ creator_fee_recipient: "  " })).creator_fee_recipient, "");
  assert.throws(() => parseLaunchDraft(finished({ creator_fee_recipient: "", creator_x_handle: "Mira" })));
});

test("curve and pool shares stay fixed while recipients consume the 0xdead remainder", () => {
  const draft = finished({ curve_bps: 5_000, pool_bps: 2_000 });
  const split = launchSplit(draft, RULES);
  assert.equal(split.pool_bps, 2_000);
  assert.equal(split.unallocated_bps, 2_750);
  assert.equal(split.sold_bps + split.unsold_bps, 5_000);
  assert.deepEqual(launchIssues(draft, { rules: RULES, logoUrl: LOGO }), []);
  const recipient = { label: "Treasury", address: `0x${"5e".repeat(32)}`, bps: 1_000 };
  const allocated = { ...draft, recipients: [recipient] };
  const after = launchSplit(allocated, RULES);
  assert.equal(after.curve_bps, split.curve_bps);
  assert.equal(after.pool_bps, split.pool_bps);
  assert.equal(after.unallocated_bps, 1_750);
  assert.deepEqual(launchIssues(allocated, { rules: RULES, logoUrl: LOGO }), []);
  assert.deepEqual(launchArguments(allocated, RULES).allocationPlan.recipients, [
    { recipient: { destination: recipient.address, vestingTerms: null }, memeBps: 1_000n, quoteBps: 0n },
    { recipient: { destination: LAUNCH_DEAD_ADDRESS, vestingTerms: null }, memeBps: 1_750n, quoteBps: 0n },
  ]);
  assert.deepEqual(valuations(allocated), valuations(draft));
  assert.notEqual(valuations(draft).curve, valuations(draft).dex);
  assert.equal(launchSplit({ ...draft, recipients: [] }, RULES).unallocated_bps, 2_750);
});

test("allocations cannot exceed supply or consume the curve, pool or Blast share", () => {
  const draft = finished({ curve_bps: 5_000, pool_bps: 2_000 });
  const recipient = { label: "Treasury", address: `0x${"5e".repeat(32)}`, bps: 2_751 };
  assert.match(launchIssues({ ...draft, recipients: [recipient] }, { rules: RULES, logoUrl: LOGO }).find(i => i.path === "recipients")!.message, /0.01%/);
  for (const pool_bps of [0, 4_751]) {
    assert.ok(launchIssues({ ...draft, pool_bps }, { rules: RULES, logoUrl: LOGO }).length > 0);
  }
});

test("legacy stored drafts preserve their old pool allocation while incoming drafts stay strict", () => {
  const { pool_bps: omitted, ...legacy } = finished({ curve_bps: 5_000 });
  assert.equal(typeof omitted, "number");
  assert.throws(() => parseLaunchDraft(legacy), LaunchDraftShapeError);
  assert.equal(parseStoredLaunchDraft(legacy, RULES).pool_bps, 4_750);
  assert.deepEqual(parseStoredLaunchDraft(finished(), RULES), finished());
  assert.equal(parseStoredLaunchDraft({ ...legacy, curve_bps: 10_000 }, RULES).pool_bps, 0);
  assert.throws(() => parseStoredLaunchDraft({ ...legacy, extra: true }, RULES), LaunchDraftShapeError);
});

test("a market cap leaves out the coins the curve can never sell from the first trade on, burned or locked", () => {
  // Half the coins are on the curve and half of those never leave it: three quarters of the FDV, at every step.
  const draft = finished({ curve_bps: 5_000, pool_bps: 2_000, virtual_quote: 1_000, graduation_target: 1_000 });
  for (const burnable of [true, false]) {
    const { opening, terminal, pool } = launchFigures({ ...draft, burnable }, RULES)!;
    assert.deepEqual([opening, terminal, pool], [1_500, 6_000, 3_693.75]);
  }
});

test("the pool's market cap is what two real graduations opened at", () => {
  // Read on chain from each `Migrated`: the pool's own price times the supply left after it.
  const dhd = finished({ virtual_quote: 500, graduation_target: 500, curve_bps: 8_194, pool_bps: 1_556 });
  assert.equal(Math.round(launchFigures(dhd, RULES)!.pool), 1_868);
  // HOHODL opened at 14,086: its sells had also burned 0.25% of the supply, which no form can know.
  const share = (label: string, digit: string, bps: number) => ({ label, address: `0x${digit.repeat(64)}`, bps });
  const hohodl = finished({ virtual_quote: 360, graduation_target: 1_824, curve_bps: 8_194, pool_bps: 1_100, recipients: [share("Team", "7", 200), share("More", "8", 256)] });
  assert.equal(Math.round(launchFigures(hohodl, RULES)!.pool), 14_127);
});

test("0xdead uses the existing allocation plan for both fixed and burn-only supply", () => {
  const draft = finished({ curve_bps: 5_000, pool_bps: 2_000 });
  for (const burnable of [false, true]) {
    const selected = { ...draft, burnable };
    assert.deepEqual(launchIssues(selected, { rules: RULES, logoUrl: LOGO }), []);
    const args = launchArguments(selected, RULES);
    assert.deepEqual(args.allocationPlan.recipients, [
      { recipient: { destination: LAUNCH_DEAD_ADDRESS, vestingTerms: null }, memeBps: 2_750n, quoteBps: 0n },
    ]);
    assert.ok(valuations(selected).dex > 0);
  }
  assert.deepEqual(launchArguments(finished(), RULES).allocationPlan.recipients, []);
});

test("the automatic allocation reserves one slot while fully allocated legacy plans retain sixteen", () => {
  const recipients = Array.from({ length: 16 }, (_, index) => ({ label: `Recipient ${index}`, address: `0x${(index + 1).toString(16).padStart(64, "0")}`, bps: 100 }));
  const draft = finished({ curve_bps: 5_000, pool_bps: 2_000, recipients: recipients.slice(0, 15) });
  assert.equal(launchRecipientLimit(draft, RULES), 15);
  assert.deepEqual(launchIssues(draft, { rules: RULES, logoUrl: LOGO }), []);
  assert.equal(launchArguments(draft, RULES).allocationPlan.recipients.length, 16);
  assert.match(launchIssues({ ...draft, recipients }, { rules: RULES, logoUrl: LOGO }).find(i => i.path === "recipients")!.message, /at most 15 wallets/);
  const full = { ...draft, recipients: recipients.map((row, index) => ({ ...row, bps: index === 15 ? 1_250 : 100 })) };
  assert.equal(launchRecipientLimit(full, RULES), 16);
  assert.deepEqual(launchIssues(full, { rules: RULES, logoUrl: LOGO }), []);
  assert.equal(launchArguments(full, RULES).allocationPlan.recipients.length, 16);
});

test("recipients are paid in tokens only, and 0x0 is refused as the contract does", () => {
  const zero = { label: "Burn", address: `0x${"0".repeat(64)}`, bps: 1_000 };
  const draft = finished({ curve_bps: 7_000, recipients: [zero] });
  assert.ok(launchIssues(draft, { rules: RULES, logoUrl: LOGO }).some((issue) => issue.path === "recipients.0.address"));
  const args = launchArguments(finished({ curve_bps: 7_000, recipients: [{ ...zero, address: `0x${"ab".repeat(32)}` }] }), RULES);
  assert.equal(args.allocationPlan.recipients[0]!.quoteBps, 0n);
  assert.equal(args.allocationPlan.lpQuoteBps, 9_850n);
});

test("a payout address that cannot be paid says what is wrong with it", () => {
  const wallet = `0x${"ab".repeat(32)}`;
  const said = (address: string) => launchIssues(finished({ curve_bps: 7_000, recipients: [{ label: "Team", address, bps: 1_000 }], creator_fee_recipient: address }), { rules: RULES, logoUrl: LOGO })
    .filter((issue) => /address|creator_fee_recipient/.test(issue.path)).map((issue) => issue.message);
  assert.deepEqual(said(wallet), []);
  assert.deepEqual(said("0x2"), ["63 characters missing", "63 characters missing"]);
  assert.deepEqual(said(`0x${"0".repeat(64)}`), ["Not a wallet", "Not a wallet"]);
  assert.deepEqual(said(wallet.slice(0, -2)), ["2 characters missing", "2 characters missing"]);
  assert.deepEqual(said(wallet.slice(2)), ["Add 0x in front", "Add 0x in front"]);
  assert.deepEqual(said("nope"), ["Not a Sui address", "Enter a full Sui address or an @handle"]);
});

test("venues follow the quote coin", () => {
  const usdc = "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC";
  const rules = { ...RULES, quotes: [...RULES.quotes, usdc] };
  const issues = launchIssues(finished({ quote_type: usdc, venue: "cetus" }), { rules, logoUrl: LOGO });
  assert.deepEqual(issues.map((issue) => issue.path), ["venue"]);
  assert.match(issues[0]!.message, /Cetus doesn't take USDC/);
  assert.deepEqual(launchIssues(finished({ quote_type: usdc, venue: "bluefin" }), { rules, logoUrl: LOGO }), []);
});

test("pool fee shares must add up to 100%, with distinct fee recipients", () => {
  const row = { label: "Ops", address: `0x${"cd".repeat(32)}`, bps: 1_000 };
  const draft = finished({ creator_fee_bps: 4_000, holders_fee_bps: 4_000, burn_fee_bps: 1_000, fee_recipients: [row] });
  assert.deepEqual(launchIssues(draft, { rules: RULES, logoUrl: LOGO }), []);
  const duplicate = finished({ creator_fee_bps: 4_000, holders_fee_bps: 4_000, fee_recipients: [row, row] });
  assert.ok(launchIssues(duplicate, { rules: RULES, logoUrl: LOGO }).some((issue) => issue.path === "fee_recipients.1.address"));
  assert.ok(launchIssues(finished({ burn_fee_bps: 100 }), { rules: RULES, logoUrl: LOGO }).some((issue) => issue.path === "fee_total"));
});

test("a draft needs its logo, name, ticker and amounts", () => {
  const issues = launchIssues(blankLaunchDraft(CREATE_SUI_QUOTE_TYPE), { rules: RULES, logoUrl: null });
  assert.deepEqual(issues.map((issue) => issue.path), ["logo", "name", "symbol", "virtual_quote", "graduation_target"]);
  for (const symbol of ["1PIP", "NEW", "TX_CONTEXT"]) {
    assert.deepEqual(launchIssues(finished({ symbol }), { rules: RULES, logoUrl: LOGO }).map((issue) => issue.path), ["symbol"], symbol);
  }
});

test("parsing is strict: exact keys, bounded values", () => {
  const draft = finished();
  assert.deepEqual(parseLaunchDraft(JSON.parse(JSON.stringify(draft))), draft);
  assert.throws(() => parseLaunchDraft({ ...draft, extra: 1 }), LaunchDraftShapeError);
  assert.throws(() => parseLaunchDraft({ ...draft, virtual_quote: 1.00001 }), (error: unknown) => error instanceof LaunchDraftShapeError && error.field === "virtual_quote");
  assert.throws(() => parseLaunchDraft({ ...draft, sell_burn_bps: 5_001 }), LaunchDraftShapeError);
  assert.throws(() => parseLaunchDraft({ ...draft, symbol: "pip" }), LaunchDraftShapeError);
});

test("amounts convert to atomic units exactly", () => {
  assert.equal(toAtomic(8_000, 9), 8_000_000_000_000n);
  assert.equal(toAtomic(0.1234, 6), 123_400n);
  assert.equal(toAtomic(12.5, 9), 12_500_000_000n);
  assert.equal(toAtomic(0, 9), 0n);
});

test("a different pool opening price is allowed without forcing recipients", () => {
  const draft = finished({ curve_bps: 10, pool_bps: 7, recipients: [{ label: "Team", address: `0x${"1".repeat(64)}`, bps: 9733 }] });
  assert.deepEqual(launchIssues(draft, { rules: RULES, logoUrl: LOGO }), []);
});

test("a first buy that rounds to no token units is a field issue", () => {
  const draft = finished({ curve_bps: 1, decimals: 6, virtual_quote: 1e9, graduation_target: 1e9, recipients: [{ label: "Team", address: `0x${"1".repeat(64)}`, bps: 9748 }], first_buy: .0001 });
  assert.ok(launchIssues(draft, { rules: RULES, logoUrl: LOGO }).length > 0);
});

/**
 * A flat billion was SUI's headroom spent on every coin. CENT holds two
 * decimals and trades near a billionth of a cent, so a billion of them is a
 * few dollars: the default $3,000 raise did not fit, and a creator could not
 * type one that did. The cap comes from the coin now.
 */
test("the largest amount comes from the coin's decimals, not from a flat number", () => {
  const u64 = 2n ** 64n - 1n;
  for (const quote of createQuotes()) {
    const cap = launchMaxAmount(quote.quote_type);
    assert.ok(cap > 0, quote.symbol);
    assert.ok(toAtomic(cap, quote.decimals) <= u64, `${quote.symbol} overflows u64 at its own cap`);
    assert.equal(Number(cap.toFixed(4)), cap, `${quote.symbol} is not exact at the typed precision`);
  }

  // Nine-decimal coins keep exactly what they had.
  assert.equal(launchMaxAmount(CREATE_SUI_QUOTE_TYPE), 1_000_000_000);
  // A two-decimal coin was never near u64, and now says so.
  const cent = createQuotes().find((quote) => quote.symbol === "CENT")!;
  assert.equal(launchMaxAmount(cent.quote_type), 10_000_000_000_000);

  // The default at CENT's price fits, which is the bug this fixes.
  const amounts = launchDefaultAmounts(cent.quote_type, 0.00000000265);
  assert.ok(amounts, "no default amounts for a coin worth a billionth of a cent");
  assert.ok(amounts.graduation_target <= launchMaxAmount(cent.quote_type));
  assert.ok(amounts.graduation_target > 1_000_000_000, "the old flat cap would have refused this");

  // A coin the registry does not know falls back rather than throwing.
  assert.equal(launchMaxAmount("0x2::nope::NOPE"), 1_000_000_000);
});

test("two-decimal launch amounts survive storage, response validation and conversion to atoms", () => {
  const cent = createQuotes().find((quote) => quote.symbol === "CENT")!;
  const draft = finished({ quote_type: cent.quote_type, graduation_target: 1_100_000_000_000.01, first_buy: 0.01 });
  const stored = parseStoredLaunchDraft(JSON.parse(JSON.stringify(draft)), RULES);
  assert.deepEqual(launchDraftSchema.parse(stored), draft);
  const args = launchArguments(stored, { ...RULES, quotes: [cent.quote_type] });
  assert.equal(args.graduationTarget, 110_000_000_000_001n);
  assert.equal(args.firstBuy, 1n);
  for (const bad of [{ first_buy: 0.001 }, { virtual_quote: 10_000_000_000_001 }, { quote_type: CREATE_SUI_QUOTE_TYPE }]) {
    const value = { ...draft, ...bad };
    assert.throws(() => parseLaunchDraft(value), LaunchDraftShapeError);
    assert.equal(launchDraftSchema.safeParse(value).success, false);
  }
});
