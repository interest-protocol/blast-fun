import assert from "node:assert/strict";
import test from "node:test";

import { mergeHolderPages } from "./holder-pages.ts";
import { holderProfit, holderRows as positions, holderThesis, sameColumns, settledColumns, tapeColumns } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import type { HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";

const holderRows = (rows: readonly HomeHolderPosition[], now: number) =>
  positions(rows, now, { atoms: 1_000_000_000_000_000n, decimals: 6 });

const NOW = 1_770_000_000_000;

function holder(over: Partial<HomeHolderPosition> = {}): HomeHolderPosition {
  return {
    actor: { type: "address", address: `0x${"a".repeat(64)}`, short: "0xaaaa…aaaa" },
    balance: "1000",
    share_bps: 500,
    value_usd: "1200.00",
    average_entry_usd: "0.000001",
    average_buy_usd: "0.0000482",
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
  assert.deepEqual(holderProfit("1.0004", null, null), { text: "+<0.1%", direction: "up" });
  assert.deepEqual(holderProfit("0.9996", null, null), { text: "−<0.1%", direction: "down" });
});

test("no profit without a figure", () => {
  assert.equal(holderProfit(null, null, null), null);
  assert.equal(holderProfit(null, "3.0000", null), null);
});

test("a transfer leaves verified buys intact while open profit stays unknown", () => {
  const [row] = holderRows([holder({ basis_complete: false })], NOW);
  assert.equal(row.averageEntry, "$48.2K");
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

test("an account with no public holder wallet has no copy target", () => {
  const [row] = holderRows([holder({
    actor: { type: "account", callsign: "mara", display_name: "Mara", avatar_url: null, x_handle: null, path: "/@mara", verified: true },
  })], NOW);
  assert.equal(row.name, "Mara");
  assert.equal(row.path, "/@mara");
  assert.equal(row.address, null);
  assert.equal(row.verified, true);
});

test("a verified single holder wallet copies in full and prefers its default SuiNS name", () => {
  const wallet = `0x${"b".repeat(64)}`;
  const item = holder({ holder_wallet: wallet, actor: {
    type: "account", callsign: "nova", avatar_url: null, display_name: null, path: "/@nova", verified: false, x_handle: null,
  } });
  const names = new Map([[wallet, "luna.sui"]]);
  const publicPage = { data: { holders: [item] }, dataUpdatedAt: 1 };
  const privatePage = { data: { holders: [holder({ actor: item.actor })] }, dataUpdatedAt: 2 };
  for (const pages of [[publicPage, privatePage], [privatePage, publicPage], [privatePage, { ...publicPage, dataUpdatedAt: 2 }], [privatePage, { ...publicPage, dataUpdatedAt: 3 }], [{ ...publicPage, dataUpdatedAt: 3 }, privatePage]]) {
    const reconciled = positions(mergeHolderPages(pages), NOW, null, names);
    assert.deepEqual(reconciled.map(row => [row.name, row.address]), [["@nova", null]]);
  }
  const [named] = positions([item], NOW, null, names);
  assert.deepEqual([named.name, named.address, named.path], ["luna.sui", wallet, "/@nova"]);
  const [fresh] = positions([item], NOW, null);
  assert.deepEqual([fresh.name, fresh.address], ["@nova", wallet]);
  const [stale] = positions([item], NOW, null, names, true);
  assert.deepEqual([stale.name, stale.address], ["@nova", null]);
  const [raw] = positions([holder({ holder_wallet: wallet })], NOW, null, names);
  assert.equal(raw.address, `0x${"a".repeat(64)}`);
});

test("a wallet reads short on screen and keeps the full address to copy", () => {
  const [row] = holderRows([holder()], NOW);
  assert.equal(row.name, "0xaaaa…aaaa");
  assert.equal(row.address, `0x${"a".repeat(64)}`);
});

test("rows are ranked in the read's order and carry a bar fraction", () => {
  const rows = holderRows([holder({ share_bps: 4000 }), holder({ share_bps: 500, actor: { type: "address", address: `0x${"b".repeat(64)}`, short: "0xbbbb…bbbb" } })], NOW);
  assert.deepEqual(rows.map((row) => row.rank), [1, 2]);
  assert.deepEqual(rows.map((row) => row.key), [`0x${"a".repeat(64)}`, `0x${"b".repeat(64)}`]);
});

test("a share under a tenth of a percent never reads as zero", () => {
  const [row] = holderRows([holder({ share_bps: 3 })], NOW);
  assert.equal(row.share, "<0.1%");
});

test("a read with no share draws no bar rather than an empty one", () => {
  const [row] = holderRows([holder({ share_bps: null })], NOW);
  assert.equal(row.share, null);
});

/**
 * The deployed backend runs `main`, whose holders read keys the cost basis by the sale
 * (`packages/server/src/modules/social/home/holders.ts:306` on `main`), so every bonding and every
 * graduated coin -- none of which had a presale -- answers `UNKNOWN_BASIS` for every holder.
 * `dev` keys it by the coin (`:384`). The tape has to be right against both.
 */
test("a column nobody on the page can answer is dropped, not filled with dashes", () => {
  const unanswered = holderRows([
    holder({ basis_complete: false, basis_usd: null, pnl_usd: null, pnl_multiple: null, average_buy_usd: null }),
    holder({ basis_complete: false, basis_usd: null, pnl_usd: null, pnl_multiple: null, average_buy_usd: null }),
  ], NOW);
  assert.deepEqual(tapeColumns(unanswered), { entry: false, profit: false, thesis: false });
});

test("one holder short of a figure keeps the column, because the others answer it", () => {
  const mixed = holderRows([
    holder(),
    holder({ basis_complete: false, basis_usd: null, pnl_usd: null, pnl_multiple: null, average_buy_usd: null }),
  ], NOW);
  assert.equal(tapeColumns(mixed).entry, true, "a dash belongs in a row, not over a whole column");
  assert.equal(mixed[1]?.averageEntry, null);
  assert.equal(mixed[1]?.profit, null);
});

test("each cost-basis column answers for itself, now that they need different things", () => {
  // The basis is complete and the P&L is answered, but this read carries no verified buy price.
  const half = holderRows([holder({ average_buy_usd: null })], NOW);
  assert.equal(half[0]?.averageEntry, null);
  assert.deepEqual(tapeColumns(half), { entry: false, profit: true, thesis: false });
  const priced = holderRows([holder({ pnl_multiple: null, pnl_usd: null })], NOW);
  assert.deepEqual(tapeColumns(priced), { entry: true, profit: false, thesis: false });
  const whole = holderRows([holder()], NOW);
  assert.deepEqual(tapeColumns(whole), { entry: true, profit: true, thesis: false });
});

test("the thesis column is independent of the figures", () => {
  const spoken = holderRows([
    holder({ basis_complete: false, basis_usd: null, pnl_usd: null, pnl_multiple: null, average_buy_usd: null, why: "Still early." }),
  ], NOW);
  assert.deepEqual(tapeColumns(spoken), { entry: false, profit: false, thesis: true });
});

test("average market cap uses the chart supply and stays unknown without it", () => {
  assert.equal(positions([holder()], NOW, null)[0]?.averageEntry, null);
  assert.equal(positions([holder()], NOW, { atoms: 0n, decimals: 6 })[0]?.averageEntry, null);
  assert.equal(holderRows([holder()], NOW)[0]?.averageEntry, "$48.2K");
  assert.equal(holderRows([holder({ average_buy_usd: "0.000000019" })], NOW)[0]?.averageEntry, "$19");
});

/*
 * The server floors `share_bps`, so anybody under a hundredth of a percent arrives as 0 -- and they
 * are in the top eight, so they hold something. A dash says "we do not know", which is the one
 * thing that is not true. Live today HEAR's eighth holder is 1 basis point, one trade from zero.
 */
test("a floored share reads as smaller than we show, not as a dash and not as none", () => {
  assert.equal(holderRows([holder({ share_bps: 0 })], NOW)[0]?.share, "<0.01%");
  assert.equal(holderRows([holder({ share_bps: 1 })], NOW)[0]?.share, "<0.1%");
  // Genuinely unanswered is still a dash, because then we really do not know.
  assert.equal(holderRows([holder({ share_bps: null })], NOW)[0]?.share, null);
});

test("a value that rounds to nothing reads as under a cent, not as zero", () => {
  // The holder owns atoms worth less than a cent. "$0" claims they own nothing.
  assert.equal(holderRows([holder({ value_usd: "0.00", balance: "1" })], NOW)[0]?.value, "<$0.01");
  // A holder with no balance at all and no value is the honest zero.
  assert.equal(holderRows([holder({ value_usd: "0.00", balance: "0" })], NOW)[0]?.value, "$0");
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
