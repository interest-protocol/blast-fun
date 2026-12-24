import assert from "node:assert/strict";
import test from "node:test";

import { FIXTURE_ALPHA_THESES } from "../../../../../../packages/server/test/fixtures/modules/launchpad-social/fixtures.ts";
import { launcherPage, currentAccountRows, publicWalletPositions, currentWalletRead, indexedDevBalance, newestDevBalance, devAccountBalance, devPosition, devWalletBalance, mergeHolderPages } from "./holder-pages.ts";
import { compactBalance, holderPosition, holderTags, holderProfit, holderRows as positions, holderTheses, sameColumns, settledColumns, tapeColumns, withOwnNames } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import type { HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";

const holderRows = (rows: readonly HomeHolderPosition[]) =>
  positions(rows, { atoms: 1_000_000_000_000_000n, decimals: 6 });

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
  assert.equal(row.averageEntry, "$48.2K");
  assert.equal(row.profit, null);
  // The rest of the row is unaffected: what it holds and what it is worth are still known.
  assert.equal(row.value, "$1.2K");
  assert.equal(row.share, "5%");
});

test("only the newest published thesis for each disclosed wallet is offered", () => {
  const post = FIXTURE_ALPHA_THESES.theses[2]!;
  const wallet = post.disclosure.walletAddress!;
  for (const stance of ["bullish", "bearish", "neutral"] as const) {
    const matches = holderTheses([{ ...post, stance }, { ...post, body: "Older" }]);
    assert.deepEqual(matches.get(wallet), { id: post.id, stance, text: post.body });
  }
});

test("creator updates, unnamed wallets and empty bodies never produce a thesis tag", () => {
  const [update, anonymous, post] = FIXTURE_ALPHA_THESES.theses;
  assert.equal(holderTheses([update!, anonymous!, { ...post!, body: " " }]).size, 0);
});

test("an account with no public holder wallet has no copy target", () => {
  const [row] = holderRows([holder({
    actor: { type: "account", callsign: "mara", display_name: "Mara", avatar_url: null, x_handle: null, path: "/@mara", verified: true },
  })]);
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
    const reconciled = positions(mergeHolderPages(pages), null, names);
    assert.deepEqual(reconciled.map(row => [row.name, row.address]), [["@nova", null]]);
  }
  const [named] = positions([item], null, names);
  assert.deepEqual([named.name, named.address, named.path], ["luna.sui", wallet, "/@nova"]);
  const [fresh] = positions([item], null);
  assert.deepEqual([fresh.name, fresh.address], ["@nova", wallet]);
  const [stale] = positions([item], null, names, true);
  assert.deepEqual([stale.name, stale.address], ["@nova", null]);
  const [raw] = positions([holder({ holder_wallet: wallet })], null, names);
  assert.equal(raw.address, `0x${"a".repeat(64)}`);
});

test("a wallet reads short on screen and keeps the full address to copy", () => {
  const [row] = holderRows([holder()]);
  assert.equal(row.name, "0xaaaa…aaaa");
  assert.equal(row.address, `0x${"a".repeat(64)}`);
});

test("rows are ranked in the read's order and carry a bar fraction", () => {
  const rows = holderRows([holder({ share_bps: 4000 }), holder({ share_bps: 500, actor: { type: "address", address: `0x${"b".repeat(64)}`, short: "0xbbbb…bbbb" } })]);
  assert.deepEqual(rows.map((row) => row.rank), [1, 2]);
  assert.deepEqual(rows.map((row) => row.key), [`0x${"a".repeat(64)}`, `0x${"b".repeat(64)}`]);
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
  ]);
  assert.deepEqual(tapeColumns(unanswered), { entry: false, profit: false });
});

test("one holder short of a figure keeps the column, because the others answer it", () => {
  const mixed = holderRows([
    holder(),
    holder({ basis_complete: false, basis_usd: null, pnl_usd: null, pnl_multiple: null, average_buy_usd: null }),
  ]);
  assert.equal(tapeColumns(mixed).entry, true, "a dash belongs in a row, not over a whole column");
  assert.equal(mixed[1]?.averageEntry, null);
  assert.equal(mixed[1]?.profit, null);
});

test("each cost-basis column answers for itself, now that they need different things", () => {
  // The basis is complete and the P&L is answered, but this read carries no verified buy price.
  const half = holderRows([holder({ average_buy_usd: null })]);
  assert.equal(half[0]?.averageEntry, null);
  assert.deepEqual(tapeColumns(half), { entry: false, profit: true });
  const priced = holderRows([holder({ pnl_multiple: null, pnl_usd: null })]);
  assert.deepEqual(tapeColumns(priced), { entry: true, profit: false });
  const whole = holderRows([holder()]);
  assert.deepEqual(tapeColumns(whole), { entry: true, profit: true });
});

test("a holder who never bought reads Received, and unknown buys stay a dash", () => {
  const sent = { average_buy_usd: null, bought_usd: "0.00", first_buy_ms: null };
  const rows = holderRows([
    holder(sent),
    holder({ ...sent, bought_usd: null }),
    holder({ ...sent, first_buy_ms: 1 }),
    holder({ average_buy_usd: null }),
  ]);
  assert.deepEqual(rows.map(row => row.neverBought), [true, false, false, false]);
  assert.equal(tapeColumns(rows).entry, false, "Received is no average: alone it opens no column");
});

test("legacy social text cannot add a thesis column or become a holder thesis", () => {
  const spoken = holderRows([
    holder({ basis_complete: false, basis_usd: null, pnl_usd: null, pnl_multiple: null, average_buy_usd: null, why: "Still early." }),
  ]);
  assert.deepEqual(tapeColumns(spoken), { entry: false, profit: false });
  assert.equal("thesis" in spoken[0]!, false);
});

test("average market cap uses the chart supply and stays unknown without it", () => {
  assert.equal(positions([holder()], null)[0]?.averageEntry, null);
  assert.equal(positions([holder()], { atoms: 0n, decimals: 6 })[0]?.averageEntry, null);
  assert.equal(holderRows([holder()])[0]?.averageEntry, "$48.2K");
  assert.equal(holderRows([holder({ average_buy_usd: "0.000000019" })])[0]?.averageEntry, "$19");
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

test("a numeric column can appear independently and remains stable between reads", () => {
  const quiet = { entry: false, profit: false };
  const entry = { entry: true, profit: false };
  assert.deepEqual(settledColumns(quiet, entry), entry);
  assert.deepEqual(settledColumns(entry, quiet), entry);
  assert.deepEqual(settledColumns(entry, { entry: false, profit: true }), { entry: true, profit: true });
});

test("sameColumns prevents redundant writes on each poll", () => {
  assert.equal(sameColumns({ entry: true, profit: true }, { entry: true, profit: true }), true);
  assert.equal(sameColumns({ entry: true, profit: true }, { entry: true, profit: false }), false);
});

test("only classified public wallets get tags, with one icon per signal", () => {
  const tags = holderTags([{ wallet: null, smart: true }, { wallet: "a", smart: true }, { wallet: "b", smart: false }], [
    { actor: "a", timestampMs: 30, labels: ["whale", "sniper"] }, { actor: "a", timestampMs: 20, labels: ["whale"] }, { actor: null, timestampMs: 10, labels: ["sniper"] },
    { actor: "c", timestampMs: 40, labels: ["sniper"] }, { actor: "d", timestampMs: 50 },
  ]);
  assert.deepEqual([...tags], [["a", new Map([["smart-money", { at: 0 }], ["whale", { at: 30 }], ["sniper", { at: 30 }]])], ["c", new Map([["sniper", { at: 40 }]])]]);
});

test("a holder tag keeps the engine's reasons from the latest trade that earned it", () => {
  const older = { whale: [{ rule: "trade_usd" as const, value: "20000", cutoff: "10000" }] };
  const newer = { whale: [{ rule: "holding_bps" as const, value: "412", cutoff: "300", balance: "412", liveSupply: "10000" }] };
  const tags = holderTags([], [
    { actor: "a", timestampMs: 20, labels: ["whale"], labelReasons: older },
    { actor: "a", timestampMs: 30, labels: ["whale"], labelReasons: newer },
    { actor: "a", timestampMs: 10, labels: ["whale"] },
  ]);
  assert.deepEqual(tags.get("a")?.get("whale"), { at: 30, reasons: newer });
});

test("the dev's line is there before its balance is read and after it is sold, regardless of the current rank", () => {
  const dev = { address: "dev", symbol: "AUG" };
  const holders = [{ address: "other", balance: 90n, shareBps: 900n }, { address: "dev", balance: 25n, shareBps: 250n }];
  assert.equal(devWalletBalance("dev", { holders, nextCursor: "more" }), 25n);
  assert.equal(devWalletBalance("dev", { holders: [], nextCursor: null }), 0n);
  const offPage = devWalletBalance("dev", { holders: holders.slice(0, 1), nextCursor: "more" });
  assert.equal(offPage, undefined);
  for (const balance of [null, undefined]) assert.deepEqual(devPosition(dev, balance, 6, "1000"), { ...dev, balance: null });
  assert.deepEqual(devPosition(dev, 25n, undefined, "1000"), { ...dev, balance: null });
  assert.deepEqual(devPosition(dev, 0n, 6, "1000"), { ...dev, decimals: 6, balance: 0n, share: 0 });
  assert.deepEqual(devPosition(dev, offPage ?? 25n, 6, "1000"), { ...dev, decimals: 6, balance: 25n, share: 250 });
  assert.equal(devPosition(dev, 1n, 6, "1000000000000000000")?.share, 0);
  assert.equal(devPosition(dev, 1n, 6, null)?.share, null);
});

test("only reuse account balances with an exact public single wallet", () => {
  const grouped = holder({
    actor: { type: "account", callsign: "mara", display_name: "Mara", avatar_url: null, x_handle: null, path: "/@mara", verified: true },
  });
  assert.equal(devAccountBalance("mara", [grouped]), undefined);
  assert.equal(publicWalletPositions([grouped]).size, 0);
  assert.equal(publicWalletPositions([{ ...grouped, holder_wallet: "dev" }]).get("dev")?.actor, grouped.actor);
  assert.equal(devAccountBalance("dev", [{ ...grouped, holder_wallet: "other" }]), undefined);
  assert.equal(devAccountBalance("dev", [{ ...grouped, holder_wallet: "dev" }]), 1000n);
  assert.equal(devAccountBalance("dev", [holder({ actor: { type: "address", address: "dev", short: "dev" }, balance: "0" })]), 0n);
});

test("a later checkpoint or direct zero wins across pagination and view switches", () => {
  const first = { holderCount: 1n, heldSupply: 25n, holders: [{ address: "dev", balance: 25n, shareBps: 250n }], nextCursor: "next", as_of: { checkpoint: 1, timestamp_ms: 10 } };
  const second = { ...first, holders: [], nextCursor: null };
  const position = indexedDevBalance("dev", [first, second]);
  assert.deepEqual(position, { at: 10, balance: 25n });
  assert.equal(indexedDevBalance("dev", [first, { ...second, as_of: { checkpoint: 2, timestamp_ms: 20 } }]), undefined);
  const pageTwo = indexedDevBalance("dev", [{ ...first, holders: [] }, { ...second, holders: first.holders }]);
  assert.deepEqual(pageTwo, position);
  const sold = { balance: 0n, at: 15 };
  assert.equal(newestDevBalance(position, sold), 0n);
  const oldPositive = { ...sold, balance: 25n };
  assert.equal(newestDevBalance({ at: 20, balance: 0n }, oldPositive), 0n);
  assert.equal(newestDevBalance(undefined, oldPositive, 20), null);
  assert.equal(newestDevBalance(position, oldPositive, 20), null);
  assert.equal(newestDevBalance({ at: 20, balance: 7n }, sold), 7n);
  assert.equal(newestDevBalance(undefined, null), null);
});

test("wallet evidence excludes expired, invalid and future observations", () => {
  for (const time of [0, null, undefined, NaN, Infinity, 101, 80]) assert.equal(currentWalletRead(time, 100, 20), false);
  assert.equal(currentWalletRead(81, 100, 20), true);
  assert.equal(currentWalletRead(100, 100, 20), true);
});

test("wallet and account balances stay compact and concentration uses raw shares", () => {
  assert.equal(compactBalance("28,191,815.162026627"), "28.19M");
  assert.equal(compactBalance("98,013,439.88322999"), "98.01M");
  assert.equal(compactBalance("140.90999999"), "140.9");
  assert.equal(compactBalance("0.005"), "<0.01");
  assert.deepEqual(holderRows([null, 1_000, 1_001, 2_040].map(share_bps => holder({ share_bps }))).map(row => row.concentrated), [false, false, true, true]);
});

test("tiny positive mobile balances show an approximation while zero stays exact", () => {
  assert.equal(compactBalance("0.001"), "≈0");
  assert.equal(compactBalance("0.000001"), "≈0");
  assert.equal(compactBalance("0"), "0");
  assert.equal(compactBalance("0.01"), "0.01");
});

test("mobile position reserves the percentage for a verified return", () => {
  const row = { value: "$2.81K", share: "3.07%", profit: null };
  assert.deepEqual(holderPosition(row, "2.5M QSUI"), { primary: "$2.81K", secondary: null });
  assert.deepEqual(holderPosition({ ...row, value: null }, "2.5M QSUI"), { primary: "2.5M QSUI", secondary: null });
  assert.deepEqual(holderPosition({ ...row, profit: { text: "−10%", direction: "down" } }, "2.5M QSUI"), { primary: "$2.81K", secondary: "−10%" });
  assert.deepEqual(holderPosition({ ...row, value: null }, "≈0 QSUI"), { primary: "≈0 QSUI", secondary: null });
});

test("a full same-checkpoint chain can replace a previously positive launcher balance with zero", () => {
  const base = { holderCount: 2n, heldSupply: 50n, as_of: { checkpoint: 2, timestamp_ms: 20 } };
  const first = { ...base, holders: [{ address: "a", balance: 30n, shareBps: 6000n }], nextCursor: "next" };
  const last = { ...base, holders: [{ address: "b", balance: 20n, shareBps: 4000n }], nextCursor: null };
  const result = indexedDevBalance("dev", [first, last]);
  assert.equal(newestDevBalance(result, { at: 15, balance: 25n }), 0n);
  assert.equal(indexedDevBalance("dev", [first]), undefined);
  assert.equal(indexedDevBalance("dev", [first, { ...last, heldSupply: 51n }]), undefined);
  assert.equal(indexedDevBalance("dev", [first, { ...last, holders: first.holders }]), undefined);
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

test("fresh launcher evidence survives pagination but an expired public association does not", () => {
  const named = holder({ holder_wallet: "dev", actor: {
    type: "account", callsign: "mara", display_name: null, avatar_url: null, x_handle: null, path: "/@mara", verified: false,
  } });
  const page = (row: HomeHolderPosition) => ({ dataUpdatedAt: 10, data: {
    holders: [row], price_as_of_ms: 10, as_of: { timestamp_ms: 10 },
  } });
  const pages = [page(named), page(holder())];
  assert.equal(launcherPage(pages, currentAccountRows(pages, 20), "dev"), pages[0].data);
  const expired = currentAccountRows(pages, 200_000);
  assert.equal(expired[0].holder_wallet, undefined);
  assert.equal(launcherPage(pages, expired, "dev"), undefined);
});

test("dev balance follows the newest disclosed wallet across address and account pages", () => {
  const page = (row: HomeHolderPosition, at: number) => ({ dataUpdatedAt: 50 - at, data: {
    holders: [row], price_as_of_ms: at, as_of: { timestamp_ms: at },
  } });
  const raw = page(holder({ balance: "100", actor: { type: "address", address: "dev", short: "dev" } }), 10);
  const named = page(holder({ balance: "40", holder_wallet: "dev", actor: {
    type: "account", callsign: "mara", display_name: null, avatar_url: null, x_handle: null, path: "/@mara", verified: false,
  } }), 20);
  for (const pages of [[raw, named], [named, raw]]) {
    const latest = launcherPage(pages, currentAccountRows(pages, 30), "dev");
    assert.deepEqual(indexedDevBalance("dev", [], latest), { at: 20, balance: 40n });
  }
  // A failed refresh keeps the public address row and withholds the account's wallet.
  const failed = [raw, named].map(each => ({ ...each, isError: true }));
  assert.equal(launcherPage(failed, currentAccountRows(failed, 30), "dev"), raw.data);
  const withheld = page(holder({ actor: named.data.holders[0]!.actor }), 25);
  const pages = [raw, named, withheld];
  assert.equal(launcherPage(pages, currentAccountRows(pages, 30), "dev"), raw.data);
});

test("an unnamed holder carries its figures under its short address, and the owner sees their own wallet named", () => {
  const mine = `0x${"b".repeat(64)}`;
  const rows = [
    holder(),
    holder({ actor: { type: "address", address: mine, short: "0xbbbb…bbbb" }, basis_usd: "100.00", pnl_usd: "50.00", pnl_multiple: "1.5000" }),
  ];
  // Anyone else: both are addresses, each with its own entry and profit.
  const outside = holderRows(rows);
  assert.deepEqual(outside.map(row => [row.name, row.path, row.profit?.text]), [["0xaaaa…aaaa", null, "+200%"], ["0xbbbb…bbbb", null, "+50%"]]);
  assert.ok(outside.every(row => row.averageEntry !== null));
  // The owner of the second wallet, whose portfolio is not shared: their own row reads as their name, the other stays.
  const account = { callsign: "kai", display_name: null, wallets: [{ address: mine, kind: "outside", verified_at_ms: 0 }] } as unknown as Parameters<typeof withOwnNames>[1];
  const own = positions(rows, { atoms: 1_000_000_000_000_000n, decimals: 6 }, withOwnNames(new Map([[mine, "kai.sui"]]), account));
  assert.deepEqual(own.map(row => [row.name, row.address, row.profit?.text]), [["0xaaaa…aaaa", rows[0]!.actor.type === "address" ? rows[0]!.actor.address : null, "+200%"], ["@kai", mine, "+50%"]]);
  // Signed out, nothing changes.
  const names = new Map([[mine, "kai.sui"]]);
  assert.equal(withOwnNames(names, null), names);
});

// A service listing is about the wallet: the individual-wallets view keeps the tag even when the
// native page's balance has moved past the accounts read's.
test("the wallet view keeps a service wallet's tag when its balance no longer matches the accounts read", async () => {
  const { walletPositions } = await import("./wallet-holders.ts");
  const address = `0x${"d".repeat(64)}`;
  const burn = holder({ actor: { type: "address", address, short: "0xdddd…dddd" }, balance: "400", service: { kind: "service", name: "Burn address" } });
  const pages = [{ holders: [{ address, balance: 500n }] }] as unknown as Parameters<typeof walletPositions>[0];
  const source = { launchId: "launch", expected: null, supply: "1000", decimals: 0 };
  const [row] = walletPositions(pages, undefined, source, false, { holders: [burn] } as unknown as Parameters<typeof walletPositions>[4]);
  assert.equal(row?.balance, "500");
  assert.deepEqual(row?.service, { kind: "service", name: "Burn address" });
  const [plain] = walletPositions(pages, undefined, source, false, { holders: [] } as unknown as Parameters<typeof walletPositions>[4]);
  assert.equal(plain?.service, undefined);
});
