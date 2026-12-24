import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { afterEach } from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");

import { NO_COST_BASIS } from "@blast/core/modules/social/contracts/portfolio.ts";
import type { SocialMePresales } from "@blast/core/modules/social/contracts/profile-page.ts";

import type { ClaimPath } from "../claim/claims";
import { FeedOverlaysProvider } from "../feed-ui/shell-bridge";
import type { ClaimsViewData } from "#web/app/(app)/(social)/claims/ClaimsView.tsx";
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const router = { bfcacheId: "test", back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch: async () => {} };
const vestingHooks = registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier === "./use-vesting-wallet") return { url: 'data:text/javascript,export function useVestingWallet() { return { wallet: null, walletLoading: false, walletError: false, busy: false, node: null }; }', shortCircuit: true };
  return nextResolve(specifier, context);
} });
const { ClaimsView } = await import("#web/app/(app)/(social)/claims/ClaimsView.tsx");
vestingHooks.deregister();
const HOLDINGS: SocialMePresales = { created: [], positions: [], watchlist: [], coins: [], vestings: [] };
const DATA: ClaimsViewData = {
  mode: "ready",
  holdings: HOLDINGS,
  holdingsFailed: false,
  hidden: false,
  rewards: { status: "loading", coins: [], latest: [], retry: () => undefined },
};
let close: (() => Promise<void>) | undefined;
let rerender: ((data: Partial<ClaimsViewData>) => Promise<void>) | undefined;
afterEach(async () => { await close?.(); close = undefined; });
const render = async (data: Partial<ClaimsViewData> = {}, path?: ClaimPath) => {
  await close?.();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  close = async () => { await act(async () => root.unmount()); container.remove(); };
  rerender = async (next) => { await act(async () => root.render(<AppRouterContext value={router}><FeedOverlaysProvider value={{ claimPath: path }}>
    <ClaimsView data={{ ...DATA, ...data, ...next }} nowMs={0} />
  </FeedOverlaysProvider></AppRouterContext>)); };
  await rerender({});
  return container.innerHTML;
};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

test("a visitor and an unfinished account each get their next step inside the message", async () => {
  const step = () => document.querySelector("[data-empty-state] a")?.textContent;
  await render({ mode: "visitor" });
  assert.equal(step(), "Sign in");
  await render({ mode: "no-account" });
  assert.equal(step(), "Continue setup");
});

test("a delayed empty creator read preserves every other section in place", async () => {
  await render({ creatorAccount: { status: "loading" }, creatorWallet: { status: "ready", address: null } });
  const caps = document.querySelector("#claims-caps");
  assert.ok(caps?.querySelector('[aria-label="Loading creator caps"]'));
  const sections = () => [...document.querySelectorAll("details")];
  const pending = sections();
  assert.ok(pending.length > 1);
  assert.equal(pending.at(-1), caps);
  await rerender!({ creatorAccount: { status: "ready", commitment: null } });
  assert.equal(document.querySelector("#claims-caps"), null);
  assert.deepEqual(sections().map(el => el.id), pending.slice(0, -1).map(el => el.id));
});

test("no section says 0 after its read failed: each row says it was not checked, and the top line never says nothing", async () => {
  const line = () => document.querySelector('[aria-live="polite"]')!.textContent!;
  const badge = (id: string) => document.querySelector(`#claims-${id} summary`)!.textContent!;
  const retry = () => undefined;
  const earnings = { status: "ready", earnings: [], vestings: [], error: "", retry, more: false, loadingMore: false, refreshing: false, refreshFailed: false, loadMore: retry } as const;
  const failed = { ...earnings, status: "error", error: "Try again" } as const;
  const noCaps = { creatorAccount: { status: "ready", commitment: null }, creatorWallet: { status: "ready", address: null } } as const;
  const lostCaps = { ...noCaps, creatorAccount: { status: "failed", retry } } as const;

  await render({ ...noCaps, launchWallets: [], creatorEarnings: earnings });
  assert.match(line(), /Nothing to claim right now/);
  assert.match(badge("presale"), /0 to claim$/);

  await render({ ...lostCaps, launchWallets: [], holdings: null, holdingsFailed: true, creatorEarnings: failed });
  assert.match(line(), /Some claims haven’t been checked/);
  for (const id of ["presale", "earnings", "caps"]) assert.match(badge(id), /Not checked$/, id);

  // One failed read among answers of zero is enough, a refresh that failed or a page not read yet included.
  for (const partly of [failed, { ...earnings, refreshFailed: true }, { ...earnings, more: true }]) {
    await render({ ...noCaps, launchWallets: [], creatorEarnings: partly });
    assert.doesNotMatch(line(), /Nothing to claim/);
    assert.match(badge("presale"), /0 to claim$/);
    assert.match(badge("earnings"), /Not checked$/);
  }
});

test("Claims leaves vesting schedules to the Vesting page: one place for them, not two (Jose, 2026-12-18)", async () => {
  const html = text(await render({}));
  assert.doesNotMatch(html, /Vesting schedules|Schedules paying you/);
});

test("A-03, A-04, P-13: with a claim path a Claims row claims in place; without one its Claim links to the sale", async () => {
  const presale = { presale_id: "0xh", symbol: "HLCN", name: "Halcyon", icon_url: "", status: "cancelled", venue: "cetus", start_ms: 0, end_ms: 0, fill_pct: 40, quote_symbol: "USDC", quote_decimals: 6, launched_ms: 1, first_unlock_ms: null } as const;
  const position = { presale, committed_usd: "250.00", committed_atoms: "250000000", status: "claimable", claimed_tokens: "0", refunded_usd: null, refunded_atoms: null, value_usd: "0.00", multiple: null, ...NO_COST_BASIS } as const;
  const vesting = { schedule_id: `0x${"70".repeat(32)}`, presale: { ...presale, status: "trading" as const }, symbol: presale.symbol, total: "400000", claimed: "25000", claimable: "1000", claimable_usd: null, start_ms: -10, cliff_end_ms: -10, end_ms: 1_000_000, vested_pct: 1 };
  const holdings = { ...HOLDINGS, positions: [position], vestings: [vesting] };
  const path = Object.assign(async () => ({ status: "failed", code: "x" }) as const, { kinds: ["claim_refund", "claim_tokens", "claim_vesting"] as const }) satisfies ClaimPath;
  const inPlace = () => render({ holdings }, path);
  assert.match(await inPlace(), /<button[^>]*data-claim="claim_refund"[^>]*>Claim<\/button>/);
  assert.match(await inPlace(), /<button[^>]*data-claim="claim_vesting"[^>]*>Claim 1,000 HLCN<\/button>/);
  const balances = await inPlace();
  assert.match(balances, /<dt>Claimed<\/dt><dd>25,000 <span>HLCN<\/span><\/dd>/);
  assert.match(balances, /<dt>Unclaimed<\/dt><dd>375,000 <span>HLCN<\/span><\/dd>/);
  assert.match(balances, /<dt>Available to claim<\/dt><dd>1,000 <span>HLCN<\/span><\/dd>/);
  assert.doesNotMatch(balances, /available now ·/);

  assert.match(await render({ holdings }), /<a (?=[^>]*aria-label="Claim HLCN refund")(?=[^>]*href="\/presale\/0xh")[^>]*>Claim<\/a>/);
});

test("a long list of presales to claim keeps its search while claims make it shorter", async () => {
  const position = (index: number) => ({ presale: { presale_id: "0x" + index, symbol: "COIN" + index, name: "Coin", icon_url: "", status: "trading", venue: "cetus", start_ms: 0, end_ms: 0, fill_pct: 100, quote_symbol: "USDC", quote_decimals: 6, launched_ms: 1, first_unlock_ms: null },
    committed_usd: "250.00", committed_atoms: "250000000", status: "claimable", claimed_tokens: "0", refunded_usd: null, refunded_atoms: null, value_usd: "0.00", multiple: null, ...NO_COST_BASIS }) as const;
  const holdings = (count: number) => ({ holdings: { ...HOLDINGS, positions: Array.from({ length: count }, (_, index) => position(index)) } });
  const search = () => document.querySelector<HTMLInputElement>('input[aria-label="Search presales to claim"]');
  await render(holdings(20));
  assert.equal(search() === null, true, "a list that fits needs no search");
  await rerender!(holdings(21));
  const field = search();
  assert.ok(field);
  await rerender!(holdings(20));
  assert.equal(search() === field, true, "the same field stays under the pointer");
});

test("a confirmed presale claim removes its button before indexed holdings refresh", async () => {
  for (const status of ["trading", "cancelled"] as const) {
    const presale = { presale_id: "0xh", symbol: "HLCN", name: "Halcyon", icon_url: "", status, venue: "cetus", start_ms: 0, end_ms: 0, fill_pct: 100, quote_symbol: "USDC", quote_decimals: 6, launched_ms: 1, first_unlock_ms: null } as const;
    const position = { presale, committed_usd: "250.00", committed_atoms: "250000000", status: "claimable", claimed_tokens: "0", refunded_usd: null, refunded_atoms: null, value_usd: "0.00", multiple: null, ...NO_COST_BASIS } as const;
    let confirm: () => void = () => undefined;
    const path: ClaimPath = () => new Promise(resolve => { confirm = () => resolve({ status: "confirmed", digest: "digest" }); });
    await render({ holdings: { ...HOLDINGS, positions: [position] } }, path);
    await act(async () => document.querySelector<HTMLButtonElement>("[data-claim]")!.click());
    assert.match(document.body.textContent ?? "", /Claiming/);
    await act(async () => confirm());
    assert.equal(document.querySelector("[data-claim]") === null, true, "success must remove the claim button while holdings still say claimable");
    assert.doesNotMatch(document.body.textContent ?? "", /0 HLCN claimed/);
    assert.equal(position.status, "claimable", "the indexed position was not changed");
  }
});

test("vesting waits for its claimed total, then enables the next claim and rejects older snapshots", async () => {
  const presale = { presale_id: "0xh", symbol: "HLCN", name: "Halcyon", icon_url: "", status: "trading", venue: "cetus", start_ms: 0, end_ms: 0, fill_pct: 100, quote_symbol: "USDC", quote_decimals: 6, launched_ms: 1, first_unlock_ms: null } as const;
  const vesting = { schedule_id: `0x${"71".repeat(32)}`, presale, symbol: presale.symbol, total: "10000000000000000", claimed: "9007199254740993.000000001", claimable: "1.000000009", claimable_usd: null, start_ms: -10, cliff_end_ms: -10, end_ms: 1_000_000, vested_pct: 1 };
  let calls = 0;
  const path: ClaimPath = async () => ({ status: "confirmed", digest: `digest-${++calls}` });
  await render({ holdings: { ...HOLDINGS, vestings: [vesting] } }, path);
  await act(async () => document.querySelector<HTMLButtonElement>("[data-claim]")!.click());
  assert.equal(document.querySelector("[data-claim]") === null, true, "a confirmed vesting claim has no stale action");
  assert.match(document.body.textContent ?? "", /Updating/);
  await rerender!({ holdings: { ...HOLDINGS, vestings: [{ ...vesting, claimed: "9007199254740993.000000002" }] } });
  assert.equal(document.querySelector("[data-claim]") === null, true, "a partial increase does not prove this claim was indexed");
  await rerender!({ holdings: { ...HOLDINGS, vestings: [{ ...vesting, claimed: "9007199254740994.000000010", claimable: "0.5" }] } });
  assert.match(document.querySelector("[data-claim]")?.textContent ?? "", /Claim 0.5 HLCN/);
  await act(async () => document.querySelector<HTMLButtonElement>("[data-claim]")!.click());
  assert.equal(calls, 2, "the newly unlocked amount can be claimed in the same session");
  await rerender!({ holdings: { ...HOLDINGS, vestings: [vesting] } });
  assert.equal(document.querySelector("[data-claim]") === null, true, "an older response cannot reopen the claimed action");
});
