import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ReactNode } from "react";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { NO_COST_BASIS } = await import("@blast/core/modules/social/contracts/portfolio.ts");
const { PublicPositions } = await import("./ProfilePositions");

/**
 * The profile's Positions list, from an account's opt-in public portfolio. The page size and the
 * small-balance fold are ours, not the read's, so they are checked here.
 */

function coin(symbol: string, value_usd: string | null) {
  return { coin_type: `0x${symbol}::c::C`, symbol, balance: "1000000000", value_usd, ...NO_COST_BASIS };
}

function portfolio(coins: ReturnType<typeof coin>[], status = "ready") {
  return {
    status: "ready" as const,
    value: {
      wallet_sync: { status, checkpoint: "10", as_of_ms: 100 },
      balances: { sui: null, usdc: null },
      positions: [], vesting: null, totals: null, trend: null, prices_as_of_ms: null, unavailable: [],
      commitments: { committed_usd: "0.00", claimable_usd: null, known_claimable_usd: "0.00" },
      coins,
    } as never,
  };
}

async function mount(node: ReactNode, t: TestContext) {
  const container = document.createElement("div");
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
  assert.doesNotMatch(container.textContent!, /small/);
});

test("the list says whose positions could not load, and when the account holds nothing", async (t) => {
  const failed = await mount(<PublicPositions name="Kai" portfolio={{ status: "error" }} />, t);
  assert.match(failed.textContent!, /Their positions could not load\./);
  const empty = await mount(<PublicPositions name="Kai" portfolio={portfolio([])} />, t);
  assert.match(empty.textContent!, /Kai holds nothing right now\./);
});

test("a syncing or stale public wallet cannot show empty or outdated holdings", async (t) => {
  const syncing = await mount(<PublicPositions name="Kai" portfolio={portfolio([], "syncing")} />, t);
  assert.match(syncing.textContent!, /Syncing/);
  assert.doesNotMatch(syncing.textContent!, /holds nothing/);
  const stale = await mount(<PublicPositions name="Kai" portfolio={portfolio([coin("KSTL", "10.00")], "stale")} />, t);
  assert.equal(rows(stale).length, 0);
  assert.match(stale.textContent!, /could not load/);
});
