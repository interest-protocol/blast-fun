import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ReactNode } from "react";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { NO_COST_BASIS } = await import("@blast/core/modules/social/contracts/portfolio.ts");
const { PublicPositions } = await import("#web/app/(app)/(social)/crew/_profile/ProfilePositions.tsx");

/**
 * The profile's Positions list, from an account's opt-in public portfolio. The page size and the
 * small-balance fold are ours, not the read's, so they are checked here.
 */

function coin(symbol: string, value_usd: string | null) {
  return { coin_type: `0x${symbol}::c::C`, symbol, balance: "1000000000", decimals: symbol === "SPEC" || symbol === "DUST" ? 10 : 9, value_usd, ...NO_COST_BASIS };
}

function portfolio(coins: ReturnType<typeof coin>[], status = "ready") {
  return {
    status: "ready" as const,
    value: {
      wallet_sync: { status, checkpoint: "10", as_of_ms: 100 },
      balances: { sui: { atoms: "0", usd: "0.00" }, usdc: { atoms: "25000000", usd: "25.00" } },
      positions: [], vesting: null, totals: null, trend: null, prices_as_of_ms: null, unavailable: [],
      commitments: { committed_usd: "0.00", claimable_usd: "0.00", known_claimable_usd: "0.00" },
      coins,
    } as never,
  };
}

async function mount(node: ReactNode, t: TestContext) {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(node));
  return container;
}

const rows = (container: HTMLElement) => [...container.querySelectorAll('[data-slot="profile-position"]')];
const button = (container: HTMLElement, label: RegExp) =>
  [...container.querySelectorAll("button")].find((element) => label.test(element.textContent ?? ""));

test("a long list pages twenty at a time, and the dust folds behind one row until it is asked for", async (t) => {
  const many = Array.from({ length: 23 }, (_, index) => coin(`BIG${index}`, `${100 + index}.00`));
  const container = await mount(<PublicPositions name="Kai" portfolio={portfolio([...many, coin("DUST", "0.40"), coin("SPEC", "0.02")])} />, t);
  assert.equal(rows(container).length, 20, "the first page");
  assert.match(container.textContent!, /Show 2 small/);
  await act(async () => button(container, /Show more/)!.click());
  assert.equal(rows(container).length, 23, "the rest of the real positions, the dust still folded");
  await act(async () => button(container, /Show 2 small/)!.click());
  assert.equal(rows(container).length, 25);
  assert.doesNotMatch(container.textContent!, /Show 2 small/);
});

test("an unpriced coin is a position, never dust: it is shown, not folded away", async (t) => {
  const container = await mount(<PublicPositions name="Kai" portfolio={portfolio([coin("LUMN", null)])} />, t);
  assert.equal(rows(container).length, 1);
  assert.match(rows(container)[0]!.textContent!, /1 LUMN/);
  assert.doesNotMatch(container.textContent!, /small|Portfolio value|\$/);
});

test("the list says whose positions could not load, and shows cash even with no other coins", async (t) => {
  const failed = await mount(<PublicPositions name="Kai" portfolio={{ status: "error" }} />, t);
  assert.match(failed.textContent!, /Their positions could not load\./);
  const empty = await mount(<PublicPositions name="Kai" portfolio={portfolio([])} />, t);
  assert.match(empty.textContent!, /Kai has no other coins\./);
  assert.match(empty.textContent!, /Portfolio value.*\$25/);
  const masked = await mount(<PublicPositions name="Kai" hidden portfolio={portfolio([])} />, t);
  assert.doesNotMatch(masked.textContent!, /25|Deposit|Withdraw/);
});

test("a syncing or stale public wallet cannot show empty or outdated holdings", async (t) => {
  const syncing = await mount(<PublicPositions name="Kai" portfolio={portfolio([], "syncing")} />, t);
  assert.match(syncing.textContent!, /Syncing/);
  assert.doesNotMatch(syncing.textContent!, /holds nothing/);
  const stale = await mount(<PublicPositions name="Kai" portfolio={portfolio([coin("KSTL", "10.00")], "stale")} />, t);
  assert.equal(rows(stale).length, 0);
  assert.match(stale.textContent!, /could not load/);
});

/** PnL by coin opens in a sheet: every figure sits on the coin's own row, with no expander. */
async function openResults(panel: HTMLElement) {
  await act(async () => button(panel, /^PnL by coin$/)!.click());
  return waitFor(() => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1), "PnL by coin sheet");
}
const coinRow = (sheet: HTMLElement, symbol: string) => [...sheet.querySelectorAll("li")].find(row => row.querySelector("b")?.textContent === symbol);

async function closedResults(t: TestContext, owner?: string) {
  const { AssetResults } = await import("#web/components/blast-ui/blocks/profile/AssetResults.tsx");
  const { PROFILE_PNL } = await import("../../../../test/fixtures/social/profile/pnl-fixtures.ts");
  const sheet = await openResults(await mount(<AssetResults assets={PROFILE_PNL.assets} owner={owner} />, t));
  await act(async () => button(sheet, /^Closed$/)!.click());
  return sheet;
}

test("the owner's closed coin shows its figures on the row and can make a coin card", async (t) => {
  const own = await closedResults(t, "kai");
  assert.doesNotMatch(own.textContent!, /KSTL/);
  const lumn = coinRow(own, "LUMN")!;
  assert.ok(lumn, "the closed coin is listed");
  assert.equal(lumn.querySelector('[aria-label="Realized −$250.00"]')?.textContent, "−$250.00");
  assert.equal(lumn.querySelector('[aria-label="Unrealized $0.00"]')?.textContent, "$0.00");
  assert.equal(lumn.querySelector("[aria-expanded]"), null, "no expander between the trader and the figures");
  assert.ok(lumn.querySelector('[aria-label="Coin card for LUMN"]'));
});

test("only the owner gets coin cards", async (t) => {
  const visitor = await closedResults(t);
  assert.equal(coinRow(visitor, "LUMN")!.querySelector('[aria-label="Coin card for LUMN"]'), null);
});

test("one unknown coin no longer hides the Card on the coins whose figures are known", async (t) => {
  const { AssetResults } = await import("#web/components/blast-ui/blocks/profile/AssetResults.tsx");
  const { PROFILE_PNL } = await import("../../../../test/fixtures/social/profile/pnl-fixtures.ts");
  const known = PROFILE_PNL.assets[0]!;
  const unknown = { ...PROFILE_PNL.assets[1]!, basis_usd: null, realized_usd: null, unrealized_usd: null, total_usd: null };
  const sheet = await openResults(await mount(<AssetResults assets={[known, unknown]} owner="kai" />, t));
  assert.ok(coinRow(sheet, known.symbol)!.querySelector(`[aria-label="Coin card for ${known.symbol}"]`));
  assert.equal(coinRow(sheet, unknown.symbol)!.querySelector('[aria-label^="Coin card"]'), null);
});

test("coin results keep verified zeroes and show a dash for unknown amounts", async (t) => {
  const { AssetResults } = await import("#web/components/blast-ui/blocks/profile/AssetResults.tsx");
  const { PROFILE_PNL } = await import("../../../../test/fixtures/social/profile/pnl-fixtures.ts");
  const asset = { ...PROFILE_PNL.assets[0]!, realized_usd: "0.00", unrealized_usd: null, total_usd: null, basis_usd: null };
  const uncertain = { ...PROFILE_PNL.assets[1]!, basis_usd: null, realized_usd: null, unrealized_usd: null, total_usd: null };
  const sheet = await openResults(await mount(<AssetResults assets={[asset, uncertain]} owner="kai" />, t));
  const kstl = coinRow(sheet, "KSTL")!;
  assert.ok(kstl.querySelector('[aria-label="Realized $0.00"]'), "a verified zero stays a zero");
  assert.ok(kstl.querySelector('[aria-label="Unrealized —"]'), "an unknown amount keeps its column with a dash");
  assert.equal(sheet.querySelector('[aria-label^="Coin card"]'), null, "a coin with an unknown figure gets no card");
  await act(async () => button(sheet, /^Open$/)!.click());
  assert.equal(coinRow(sheet, "LUMN"), undefined);
  await act(async () => button(sheet, /^Closed$/)!.click());
  assert.match(sheet.textContent!, /No closed positions/);
});
