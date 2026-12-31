import assert from "node:assert/strict";
import test from "node:test";

import { currentAccountRows, currentWalletRead, mergeHolderPages } from "./holder-pages.ts";
import { compactBalance, holderProfit, holderRows } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import type { HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";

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
  const [row] = holderRows([holder({ basis_complete: false })]);
  assert.equal(row.profit, null);
  // The rest of the row is unaffected: what it holds and what it is worth are still known.
  assert.equal(row.value, "$1.2K");
  assert.equal(row.share, "5%");
});

test("large holdings match Checks and show the first hundredth over 10%", () => {
  const values = [999, 1000, 1001, 1009, 1010, 1367, 1489, 9999, 10000];
  assert.deepEqual(values.map(share_bps => holderRows([holder({ share_bps })])[0]?.share),
    ["9.9%", "10%", "10.01%", "10.09%", "10.1%", "13.6%", "14.8%", "99.9%", "100%"]);
});

test("a share under a tenth of a percent never reads as zero", () => {
  const [row] = holderRows([holder({ share_bps: 3 })]);
  assert.equal(row.share, "0.03%");
});

test("a read with no share draws no bar rather than an empty one", () => {
  const [row] = holderRows([holder({ share_bps: null })]);
  assert.equal(row.share, null);
});

/*
 * The server floors `share_bps`, so anybody under a hundredth of a percent arrives as 0 -- and they
 * are in the top eight, so they hold something. A dash says "we do not know", which is the one
 * thing that is not true. Live today HEAR's eighth holder is 1 basis point, one trade from zero.
 */
test("a floored share reads as smaller than we show, not as a dash and not as none", () => {
  assert.equal(holderRows([holder({ share_bps: 0 })])[0]?.share, "≈0%");
  assert.equal(holderRows([holder({ share_bps: 1 })])[0]?.share, "0.01%");
  // Genuinely unanswered is still a dash, because then we really do not know.
  assert.equal(holderRows([holder({ share_bps: null })])[0]?.share, null);
});

test("a value that rounds to nothing reads as under a cent, not as zero", () => {
  // The holder owns atoms worth less than a cent. "$0" claims they own nothing.
  assert.equal(holderRows([holder({ value_usd: "0.00", balance: "1" })])[0]?.value, "<$0.01");
  // A holder with no balance at all and no value is the honest zero.
  assert.equal(holderRows([holder({ value_usd: "0.00", balance: "0" })])[0]?.value, "$0");
});

test("wallet evidence excludes expired, invalid and future observations", () => {
  for (const time of [0, null, undefined, NaN, Infinity, 101, 80]) assert.equal(currentWalletRead(time, 100, 20), false);
  assert.equal(currentWalletRead(81, 100, 20), true);
  assert.equal(currentWalletRead(100, 100, 20), true);
});

test("wallet and account balances stay compact", () => {
  assert.equal(compactBalance("28,191,815.162026627"), "28.19M");
  assert.equal(compactBalance("98,013,439.88322999"), "98.01M");
  assert.equal(compactBalance("140.90999999"), "140.9");
  assert.equal(compactBalance("0.005"), "<0.01");
});

test("tiny positive mobile balances show an approximation while zero stays exact", () => {
  assert.equal(compactBalance("0.001"), "≈0");
  assert.equal(compactBalance("0.000001"), "≈0");
  assert.equal(compactBalance("0"), "0");
  assert.equal(compactBalance("0.01"), "0.01");
});

test("returns expire per account page while identity and average entry survive", () => {
  const page = (address: string, price_as_of_ms: number) => ({ dataUpdatedAt: 200_000, data: {
    price_as_of_ms, as_of: { timestamp_ms: 200_000 }, holders: [holder({ actor: { type: "address", address, short: address } })],
  } });
  const [expired, fresh] = currentAccountRows([page("a", 1), page("b", 199_000)], 200_000);
  assert.deepEqual([expired.value_usd, expired.pnl_usd, expired.pnl_multiple], [null, null, null]);
  assert.equal(expired.average_entry_usd, fresh.average_entry_usd);
  assert.equal(fresh.value_usd, "1200.00");
});

// Fails if a wallet that an account showed once, and no longer does, comes back from an older page of the list.
test("a wallet shown in one read and withheld in another is not shown, whichever came last", () => {
  const actor = { type: "account", callsign: "nova", avatar_url: null, display_name: null, path: "/@nova", verified: false, x_handle: null } as const;
  const shown = { data: { holders: [holder({ actor, holder_wallet: `0x${"b".repeat(64)}` })] }, dataUpdatedAt: 1 };
  const withheld = { data: { holders: [holder({ actor })] }, dataUpdatedAt: 2 };
  for (const pages of [[shown, withheld], [withheld, shown], [withheld, { ...shown, dataUpdatedAt: 3 }]]) {
    assert.deepEqual(mergeHolderPages(pages).map(row => row.holder_wallet), [undefined]);
  }
});
