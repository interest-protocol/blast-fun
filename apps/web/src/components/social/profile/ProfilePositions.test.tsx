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

test("only the owner can make a lifetime coin card and a verified exit survives missing account history", async (t) => {
  const { AssetResults } = await import("#web/components/blast-ui/blocks/profile/AssetResults.tsx");
  const { PROFILE_PNL } = await import("../../../../test/fixtures/social/profile/pnl-fixtures.ts");
  async function results(complete: boolean, owner?: string) {
    const panel = await mount(<AssetResults assets={PROFILE_PNL.assets} complete={complete} owner={owner} />, t);
    await act(async () => { panel.querySelector("details")!.open = true; });
    const closed = await waitFor(() => button(panel, /^Closed$/), "PnL filters");
    await act(async () => closed.click());
    return panel;
  }
  const own = await results(true, "kai");
  assert.match(own.textContent!, /LUMN/);
  assert.doesNotMatch(own.textContent!, /KSTL/);
  const toggle = own.querySelector<HTMLButtonElement>('[aria-label="PnL details for LUMN"]')!;
  const details = own.querySelector<HTMLElement>('[id="' + toggle.getAttribute("aria-controls") + '"]')!;
  assert.equal(details.hidden, true);
  assert.match(own.textContent!, /LUMNClosed−\$250.00/);
  await act(async () => toggle.click());
  assert.equal(details.hidden, false);
  assert.match(details.textContent!, /Realized −\$250.00Unrealized \$0.00/);
  assert.ok(details.querySelector('[aria-label="Coin card for LUMN"]'));
  await act(async () => toggle.click());
  assert.equal(details.hidden, true);
  const other = await results(true);
  assert.match(other.textContent!, /LUMN/);
  await act(async () => other.querySelector<HTMLButtonElement>('[aria-label="PnL details for LUMN"]')!.click());
  assert.doesNotMatch(other.textContent!, /Coin card/);
  const partial = await results(false, "kai");
  assert.match(partial.textContent!, /LUMNClosed/);
  assert.doesNotMatch(partial.textContent!, /KSTL/);
  await act(async () => partial.querySelector<HTMLButtonElement>('[aria-label="PnL details for LUMN"]')!.click());
  assert.equal(partial.querySelector('[aria-label="Coin card for LUMN"]'), null);
});

test("coin results keep verified zeroes and omit unknown amounts", async (t) => {
  const { AssetResults } = await import("#web/components/blast-ui/blocks/profile/AssetResults.tsx");
  const { PROFILE_PNL } = await import("../../../../test/fixtures/social/profile/pnl-fixtures.ts");
  const asset = { ...PROFILE_PNL.assets[0]!, realized_usd: "0.00", unrealized_usd: null, total_usd: null, basis_usd: null };
  const uncertain = { ...PROFILE_PNL.assets[1]!, basis_usd: null, realized_usd: null, unrealized_usd: null, total_usd: null };
  const panel = await mount(<AssetResults assets={[asset, uncertain]} complete={false} owner="kai" />, t);
  await act(async () => { panel.querySelector("details")!.open = true; });
  await waitFor(() => button(panel, /^All$/), "PnL filters");
  assert.match(panel.textContent!, /LUMN/);
  assert.equal(panel.querySelector('[aria-label="PnL details for LUMN"]'), null);
  await act(async () => button(panel, /^Open$/)!.click());
  assert.doesNotMatch(panel.textContent!, /LUMN/);
  const toggle = panel.querySelector<HTMLButtonElement>('[aria-label="PnL details for KSTL"]')!;
  await act(async () => toggle.click());
  const details = panel.querySelector<HTMLElement>('[id="' + toggle.getAttribute("aria-controls") + '"]')!;
  assert.equal(details.hidden, false);
  assert.equal(details.textContent, "Realized $0.00");
  assert.match(panel.textContent!, /KSTLOpenRealized \$0\.00/);
  assert.doesNotMatch(panel.textContent!, /Unrealized|Total|Unknown|—|Coin card/);
  await act(async () => button(panel, /^Closed$/)!.click());
  assert.match(panel.textContent!, /No matching trades/);
  assert.doesNotMatch(panel.textContent!, /LUMN|KSTL/);
});
