import assert from "node:assert/strict";
import test from "node:test";

import { holderProfit, holderRows, holderThesis, sameColumns, settledColumns, tapeColumns } from "./holders-tape.ts";
import type { HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";

const NOW = 1_770_000_000_000;

// A billion coins at 6 decimals: the supply the page's own headline and chart axis measure against.
const SUPPLY = { atoms: 1_000_000_000_000_000n, decimals: 6 } as const;


function holder(over: Partial<HomeHolderPosition> = {}): HomeHolderPosition {
  return {
    actor: { type: "address", address: `0x${"a".repeat(64)}`, short: "0xaaaa…aaaa" },
    balance: "1000",
    share_bps: 500,
    value_usd: "1200.00",
    average_entry_usd: "0.0000482",
    why: null,
    basis_usd: "400.00",
    basis_complete: true,
    pnl_usd: "800.00",
    pnl_multiple: "3.0000",
    ...over,
  } as HomeHolderPosition;
}

test("a gain reads as the app's signed percentage, and as a multiple once that stops being readable", () => {
  // 3x the money is up 200%: the multiple, less the stake they already had.
  assert.deepEqual(holderProfit("3.0000", "800.00", "400.00"), { text: "+200%", direction: "up" });
  // The app's own signed percentage (`signPct`), so this column reads like every other one.
  assert.equal(holderProfit("1.0640", null, null)?.text, "+6.4%");
  assert.equal(holderProfit("4.3800", null, null)?.text, "+338%");
  // Past 10x a percentage is a figure nobody takes in, and it runs out of the column and over the
  // thesis beside it. A win that big reads as the multiple, compacted.
  // Unsigned: a multiple is a count, not a change. The app writes `4.2x` everywhere else, and
  // "+10x" reads as eleven times to anybody who reads the plus. The direction is still carried.
  assert.deepEqual(holderProfit("84.2500", null, null), { text: "84.3\u00d7", direction: "up" });
  assert.equal(holderProfit("8230452.1", null, null)?.text, "8.2M\u00d7");
  // The boundary: just under 10x is still a percentage, exactly 10x is the multiple.
  assert.equal(holderProfit("9.9000", null, null)?.text, "+890%");
  assert.equal(holderProfit("10.0000", null, null)?.text, "10\u00d7");
});

test("a loss renders in full and in red, with nothing softening it", () => {
  const loss = holderProfit("0.3600", "-642.50", "1003.90");
  assert.equal(loss?.direction, "down");
  // The minus is the real minus sign and the figure is the whole figure.
  assert.equal(loss?.text, "\u221264%");
  // A holder who lost everything reads as that, not as a dash and not as nothing.
  assert.equal(holderProfit("0", null, null)?.text, "\u2212100%");
});

test("the two amounts answer the change when the read sends no multiple", () => {
  assert.equal(holderProfit(null, "400.00", "800.00")?.text, "+50%");
  // Never a division by a basis of zero: no basis, no figure.
  assert.equal(holderProfit(null, "400.00", "0"), null);
});

test("a twentieth of a percent either way is flat, not a direction", () => {
  assert.equal(holderProfit("1.0000", "0.00", "800.00")?.direction, "flat");
  assert.equal(holderProfit("1.0000", "0.00", "800.00")?.text, "0%");
  assert.equal(holderProfit("1.0004", null, null)?.direction, "flat");
});

test("no profit without a figure", () => {
  assert.equal(holderProfit(null, null, null), null);
  assert.equal(holderProfit(null, "3.0000", null), null);
});

test("an incomplete basis states no average buy and no profit", () => {
  // Part of the balance arrived unpriced (a transfer, an airdrop, a vesting claim), so an average
  // buy would be a number the page states as fact while a trader sizes a buy against it.
  const [row] = holderRows([holder({ basis_complete: false })], NOW);
  assert.equal(row.averageEntry, null);
  assert.equal(row.profit, null);
  // The rest of the row is unaffected: what it holds and what it is worth are still known.
  assert.equal(row.value, "$1.2K");
  assert.equal(row.share, "5%");
});

test("the thesis carries its rockets and its age", () => {
  const thesis = holderThesis(
    holder({ why: "Holders doubled this week while the price held.", why_rockets: 12, why_at_ms: NOW - 3_600_000, why_entry_id: "a:1:2:3:4" }),
    NOW,
  );
  assert.deepEqual(thesis, { text: "Holders doubled this week while the price held.", rockets: 12, age: "1h", entryId: "a:1:2:3:4" });
});

test("a caller that did not ask for the why fields gets a thesis with no rockets and no age", () => {
  // `?why=1` is opt-in, so the three fields arrive absent rather than null. Absent means nobody
  // asked; it must not become a zero the row prints as a measured count.
  const thesis = holderThesis(holder({ why: "Still early." }), NOW);
  assert.deepEqual(thesis, { text: "Still early.", rockets: null, age: null, entryId: null });
});

test("no thesis where the holder wrote none, or only whitespace", () => {
  assert.equal(holderThesis(holder({ why: null }), NOW), null);
  assert.equal(holderThesis(holder({ why: "   " }), NOW), null);
});

test("an account holder reads as its name and keeps no address to copy", () => {
  const [row] = holderRows([holder({
    actor: { type: "account", callsign: "mara", display_name: "Mara", avatar_url: null, x_handle: null, path: "/@mara", verified: true },
  })], NOW);
  assert.equal(row.name, "Mara");
  assert.equal(row.path, "/@mara");
  assert.equal(row.address, null);
  assert.equal(row.verified, true);
});

test("a wallet reads short on screen and keeps the full address to copy", () => {
  const [row] = holderRows([holder()], NOW);
  assert.equal(row.name, "0xaaaa…aaaa");
  assert.equal(row.address, `0x${"a".repeat(64)}`);
});

test("rows are ranked in the read's order and carry a bar fraction", () => {
  const rows = holderRows([holder({ share_bps: 4000 }), holder({ share_bps: 500, actor: { type: "address", address: `0x${"b".repeat(64)}`, short: "0xbbbb…bbbb" } })], NOW);
  assert.deepEqual(rows.map((row) => row.rank), [1, 2]);
  assert.deepEqual(rows.map((row) => row.shareFraction), [0.4, 0.05]);
  assert.deepEqual(rows.map((row) => row.key), [`0x${"a".repeat(64)}`, `0x${"b".repeat(64)}`]);
});

test("a share under a tenth of a percent never reads as zero", () => {
  const [row] = holderRows([holder({ share_bps: 3 })], NOW);
  assert.equal(row.share, "<0.1%");
});

test("a read with no share draws no bar rather than an empty one", () => {
  const [row] = holderRows([holder({ share_bps: null })], NOW);
  assert.equal(row.share, null);
  assert.equal(row.shareFraction, null);
});

/**
 * The deployed backend runs `main`, whose holders read keys the cost basis by the sale
 * (`packages/server/src/modules/social/home/holders.ts:306` on `main`), so every bonding and every
 * graduated coin -- none of which had a presale -- answers `UNKNOWN_BASIS` for every holder.
 * `dev` keys it by the coin (`:384`). The tape has to be right against both.
 */
test("a column nobody on the page can answer is dropped, not filled with dashes", () => {
  const unanswered = holderRows([
    holder({ basis_complete: false, basis_usd: null, pnl_usd: null, pnl_multiple: null, average_entry_usd: null }),
    holder({ basis_complete: false, basis_usd: null, pnl_usd: null, pnl_multiple: null, average_entry_usd: null }),
  ], NOW);
  assert.deepEqual(tapeColumns(unanswered), { entry: false, profit: false, thesis: false });
});

test("one holder short of a figure keeps the column, because the others answer it", () => {
  const mixed = holderRows([
    holder(),
    holder({ basis_complete: false, basis_usd: null, pnl_usd: null, pnl_multiple: null, average_entry_usd: null }),
  ], NOW, SUPPLY);
  assert.equal(tapeColumns(mixed).entry, true, "a dash belongs in a row, not over a whole column");
  assert.equal(mixed[1]?.averageEntry, null);
  assert.equal(mixed[1]?.profit, null);
});

/*
 * These two used to stand or fall together, because both were the cost basis answered twice. Bought
 * at now needs a second thing -- the supply, because it is a market cap and not a price per coin --
 * so they can part, and each has to answer for itself. Coupled, a page with the basis and no cap
 * drew the heading over eight dashes, which is the fault `tapeColumns` exists to prevent.
 */
test("each cost-basis column answers for itself, now that they need different things", () => {
  // The basis is complete and the P&L is answered, but this read carries no average entry.
  const half = holderRows([holder({ average_entry_usd: null })], NOW, SUPPLY);
  assert.equal(half[0]?.averageEntry, null);
  assert.deepEqual(tapeColumns(half), { entry: false, profit: true, thesis: false });
  // The other direction cannot happen: a cap with no profit would need the basis for one and not
  // the other, and both still need the basis before either needs anything else.
  const whole = holderRows([holder()], NOW, SUPPLY);
  assert.deepEqual(tapeColumns(whole), { entry: true, profit: true, thesis: false });
});

test("the thesis column is independent of the figures", () => {
  const spoken = holderRows([
    holder({ basis_complete: false, basis_usd: null, pnl_usd: null, pnl_multiple: null, average_entry_usd: null, why: "Still early." }),
  ], NOW);
  assert.deepEqual(tapeColumns(spoken), { entry: false, profit: false, thesis: true });
});

/*
 * The board asks for the market cap the holder bought in at, and the read answers a price per coin.
 * Nothing else on the page is a price per coin: the viewer's own line above the tape reads
 * "In at $12K" and the chart defaults to market cap, so a per-coin price here cannot be read
 * against either. The column states one quantity, the way `holder-line.ts` states it.
 */
test("Bought at is the market cap at entry, not the price per coin", () => {
  // 0.0000482 a coin against a billion coins is a $48.2K cap.
  assert.equal(holderRows([holder()], NOW, SUPPLY)[0]?.averageEntry, "$48.2K");
  // Exact arithmetic, not floating point: these are token atoms times a decimal price, and a cap a
  // trader sizes a buy against must not drift a dollar because the price had seven decimals.
  assert.equal(holderRows([holder({ average_entry_usd: "0.000000019" })], NOW, SUPPLY)[0]?.averageEntry, "$19");
});

test("without a supply the cap is drawn for nobody, rather than guessed for everybody", () => {
  const rows = holderRows([holder()], NOW, null);
  assert.equal(rows[0]?.averageEntry, null);
  // And so the column drops, exactly as it does when the basis is unanswered: no row shows a figure
  // where another shows a dash.
  assert.equal(tapeColumns(rows).entry, false);
});

test("an incomplete basis answers nothing, supply or no supply", () => {
  assert.equal(holderRows([holder({ basis_complete: false })], NOW, SUPPLY)[0]?.averageEntry, null);
});

/*
 * The server floors `share_bps`, so anybody under a hundredth of a percent arrives as 0 -- and they
 * are in the top eight, so they hold something. A dash says "we do not know", which is the one
 * thing that is not true. Live today HEAR's eighth holder is 1 basis point, one trade from zero.
 */
test("a floored share reads as smaller than we show, not as a dash and not as none", () => {
  assert.equal(holderRows([holder({ share_bps: 0 })], NOW, SUPPLY)[0]?.share, "<0.01%");
  assert.equal(holderRows([holder({ share_bps: 1 })], NOW, SUPPLY)[0]?.share, "<0.1%");
  // Genuinely unanswered is still a dash, because then we really do not know.
  assert.equal(holderRows([holder({ share_bps: null })], NOW, SUPPLY)[0]?.share, null);
});

test("a value that rounds to nothing reads as under a cent, not as zero", () => {
  // The holder owns atoms worth less than a cent. "$0" claims they own nothing.
  assert.equal(holderRows([holder({ value_usd: "0.00", balance: "1" })], NOW, SUPPLY)[0]?.value, "<$0.01");
  // A holder with no balance at all and no value is the honest zero.
  assert.equal(holderRows([holder({ value_usd: "0.00", balance: "0" })], NOW, SUPPLY)[0]?.value, "$0");
});

/*
 * A column may arrive and may not leave. `tapeColumns` answers what this read has, and the thesis
 * column is drawn when any of the top eight wrote one -- so the day the one writer is outbid out of
 * eighth place, three columns leave the table and Value slides 366px in today's four-column set.
 * That is a column vanishing under the eyes of someone reading it.
 */
test("the column set widens with a read and never narrows", () => {
  const quiet = { entry: false, profit: false, thesis: false } as const;
  const thesis = { entry: false, profit: false, thesis: true } as const;
  assert.deepEqual(settledColumns(quiet, thesis), thesis, "a column arrives when its data does");
  assert.deepEqual(settledColumns(thesis, quiet), thesis, "and does not leave when the data does");
  // Each column settles on its own: the basis arriving must not drag the thesis in with it.
  assert.deepEqual(settledColumns(thesis, { entry: true, profit: true, thesis: false }),
    { entry: true, profit: true, thesis: true });
});

test("sameColumns is what stops the widening from writing state on every poll", () => {
  assert.equal(sameColumns({ entry: true, profit: true, thesis: false }, { entry: true, profit: true, thesis: false }), true);
  assert.equal(sameColumns({ entry: true, profit: true, thesis: false }, { entry: true, profit: true, thesis: true }), false);
});
