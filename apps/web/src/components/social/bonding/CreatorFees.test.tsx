import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import type { ReactElement } from "react";

import { normalizeSuiAddress } from "@mysten/sui/utils";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import type { ClaimPath } from "#web/components/social/claim/claims.ts";
import { createTestQueryClient, settleQueries } from "#web/lib/query/test-client.ts";
import { wordsOf } from "../../../../test/fixtures/generated-picture.ts";
import { installTestDom, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const capOwner = normalizeSuiAddress("0x2");
const launchId = normalizeSuiAddress("0x3");

registerHooks({ resolve(specifier, context, next) {
  if (context.parentURL?.endsWith("/bonding/creator-rewards.ts")) {
    if (specifier.endsWith("/browser-rewards.ts")) {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,export const readLaunchRewards = (...args) => globalThis.readFeeTestRewards(...args);',
      };
    }
  }
  return next(specifier, context);
} });

installTestDom();
const { act, useEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { ShellActionsProvider } = await import("#web/components/blast-ui/shell-actions.tsx");
const { showWallet, useWallet } = await import("#web/components/social/app-home/wallet/wallet-store.ts");
const { FeedOverlaysProvider } = await import("#web/components/social/feed-ui/shell-bridge.tsx");
const { PortalHost } = await import("#web/components/ui-libraries/portal.ts");
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const { CreatorFees } = await import("./CreatorFees.tsx");

test("only the assigned account can claim rights and the fee-cap wallet can withdraw", async (t) => {
  let inView: (visible: boolean) => void = () => {};
  const observer = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class extends observer {
    constructor(callback: IntersectionObserverCallback) {
      super(callback);
      inView = (visible) => callback([{ isIntersecting: visible } as IntersectionObserverEntry], this);
    }
  };
  t.after(() => { globalThis.IntersectionObserver = observer; });
  let feeReads = 0;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = createTestQueryClient();
  let owner = "";
  let claimed = false;
  let walletReady = false;
  const opened: string[] = [];
  let refreshed = 0;
  let eligibilityReads = 0;
  const actions: string[] = [];
  let status = "fresh";
  let quote = { accrued: 2_000_000_000n, outstanding: 2_000_000_000n, claimed: 0n };
  let pool: typeof quote | null = null;
  let poolMeme = { accrued: 0n, outstanding: 0n, claimed: 0n };
  const chain = globalThis as typeof globalThis & {
    readFeeTestRewards?: () => unknown;
  };
  chain.readFeeTestRewards = async () => {
    feeReads++;
    return { status, provenance: { checkpoint: 100 }, data: { kind: "answer", value: {
      creator: { meme: { accrued: 0n, outstanding: 0n, claimed: 0n }, quote },
      vault: pool ? { creator: { meme: poolMeme, quote: pool } } : null,
    } } };
  };
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const path = new URL(input, "http://localhost").pathname;
    const account = new Headers(init.headers).get("authorization");
    if (path === "/api/social/me/creator-caps") {
      eligibilityReads += 1;
      if (account !== "Bearer recipient") return Response.json({ error: { code: "not_creator_recipient" } }, { status: 403 });
      return walletReady
        ? Response.json({ launch_id: launchId, claimant: capOwner })
        : Response.json({ error: { code: "blast_wallet_missing", reasons: ["creator_recipient_verified"] } }, { status: 409 });
    }
    if (path.startsWith("/api/launchpad/creator-caps/")) return Response.json({ owner });
    if (path === "/api/social/me/wallet") return Response.json({ address: account === "Bearer recipient" ? capOwner : normalizeSuiAddress("0x1"), signer: "privy", fee: "sponsored", coins: null, as_of_ms: 1 });
    return Response.json({ error: { code: "not_found" } }, { status: 404 });
  });
  t.after(async () => {
    await act(async () => { showWallet(null); root.unmount(); });
    client.clear();
    container.remove();
    delete chain.readFeeTestRewards;
  });

  const claimPath: ClaimPath = async (target) => {
    actions.push(target.kind);
    if (target.kind === "claim_creator_caps") {
      assert.equal(target.expectedWallet, capOwner);
      claimed = true;
      owner = capOwner;
    } else if (target.kind === "claim_launch_all_fees" && pool) {
      // One transaction takes both ledgers' fees.
      pool = { ...pool, claimed: pool.accrued, outstanding: 0n };
      quote = { ...quote, claimed: quote.accrued, outstanding: 0n };
    } else {
      quote = { ...quote, claimed: quote.outstanding, outstanding: 0n };
    }
    return { status: "confirmed", digest: "1".repeat(32) };
  };
  const router = { bfcacheId: "test", push() {}, replace() {}, back() {}, forward() {}, prefetch() {}, hmrRefresh() {}, refresh() { refreshed += 1; } };
  const panel = () => container.querySelector('section[aria-label="Creator fees"]');
  const button = () => panel()?.querySelector<HTMLButtonElement>("button:not([aria-expanded])");
  /** The wallet Home shares: opening it is what makes the missing Blast wallet. */
  function Wallet() {
    const { view } = useWallet();
    useEffect(() => {
      if (view === null) return;
      opened.push(view);
      walletReady = true;
    }, [view]);
    return null;
  }
  async function render(account?: "launcher" | "recipient") {
    await act(async () => root.render(
      <AppRouterContext.Provider value={router}>
        <QueryProvider client={client}>
          <SocialViewerProvider signedIn={!!account} sessionIdentity={account} getAccessToken={async () => account ?? null}>
            <ShellActionsProvider>
              <Wallet />
              <FeedOverlaysProvider value={{ claimPath }}>
              <CreatorFees launch={{ launchId, name: "Test" }} recipientPending={!claimed}
                capId={claimed ? normalizeSuiAddress("0x4") : null} expected={null}
                units={{ symbol: "TEST", memeDecimals: 9, quoteSymbol: "SUI", quoteDecimals: 9, quoteType: SUI_COIN_TYPE }} />
              </FeedOverlaysProvider>
            </ShellActionsProvider>
          </SocialViewerProvider>
        </QueryProvider>
      </AppRouterContext.Provider>,
    ));
    await act(async () => settleQueries(client));
  }

  const totals = () => [...(panel()?.querySelectorAll("dl > div") ?? [])].map(wordsOf);
  const quoteRow = () => panel()?.querySelector("dl > div:first-child dd")?.textContent;
  await render();
  assert.equal(feeReads, 0, "the ledger adds no requests above the chart");
  await act(async () => inView(true));
  await act(async () => settleQueries(client));
  assert.equal(quoteRow(), "2 SUI");
  assert.equal(button(), null);
  assert.deepEqual(totals(), ["Available2 SUI", "Total claimed0 SUI"]);
  assert.doesNotMatch(panel()?.textContent ?? "", /Details|Total earned/);
  assert.equal(panel()?.querySelector('[aria-label="Edit coin details"]'), null);
  assert.equal(eligibilityReads, 0);
  await render("launcher");
  assert.equal(button(), null);
  assert.equal(quoteRow(), "2 SUI");
  await render("recipient");
  assert.equal(feeReads, 1, "wallet changes reuse public figures");
  assert.equal(button()?.textContent, "Set up wallet");
  await act(async () => button()?.click());
  assert.deepEqual(opened, ["deposit"]);
  await act(async () => [...(panel()?.querySelectorAll("button") ?? [])].find((action) => action.textContent === "Check again")?.click());
  await waitFor(() => button()?.textContent === "Claim creator rights", "claim after the Blast wallet is ready");
  await act(async () => button()?.click());
  await waitFor(() => refreshed === 1, "the coin page refresh after claiming");
  assert.deepEqual(actions, ["claim_creator_caps"]);

  await render("launcher");
  assert.equal(button(), null);
  assert.equal(quoteRow(), "2 SUI");
  status = "stale";
  await act(async () => { await client.invalidateQueries({ queryKey: ["blast", "public", "creator-fees"] }); });
  await render("recipient");
  assert.match(panel()?.textContent ?? "", /Retrying automatically/);
  assert.equal(quoteRow(), "2 SUI", "keep the public balance while the next read recovers");
  assert.equal(button()?.textContent, "Refresh");
  status = "fresh";
  await act(async () => button()?.click());
  await waitFor(() => button()?.textContent === "Claim 2 SUI", "the fresh balance after retry");
  assert.equal(quoteRow(), "2 SUI");
  await act(async () => button()?.click());
  await waitFor(() => button()?.disabled && quoteRow() === "0 SUI", "the withdrawn balance to settle and disable withdrawals");
  assert.deepEqual(actions, ["claim_creator_caps", "claim_launch_fees"]);
  assert.equal(quoteRow(), "0 SUI");
  pool = { accrued: 1_000_000_000n, claimed: 0n, outstanding: 1_000_000_000n };
  await act(async () => { await client.invalidateQueries({ queryKey: ["blast", "public", "creator-fees"] }); });
  const poolAction = () => panel()?.querySelector<HTMLButtonElement>('[data-claim="claim_launch_all_fees"]');
  await waitFor(() => poolAction()?.textContent === "Claim 1 SUI", "one claim for both ledgers after graduation");
  assert.deepEqual(totals(), ["Available1 SUI", "Total claimed2 SUI"]);
  assert.equal(button(), poolAction(), "one Claim, whichever ledgers hold the fees");
  await act(async () => poolAction()?.click());
  await waitFor(() => panel()?.querySelectorAll("button:disabled").length === 1 && quoteRow() === "0 SUI", "pool claim settles");
  assert.deepEqual(actions, ["claim_creator_caps", "claim_launch_fees", "claim_launch_all_fees"]);
  await render("launcher");
  assert.deepEqual(totals(), ["Available0 SUI", "Total claimed3 SUI"]);
  assert.doesNotMatch(panel()?.textContent ?? "", /curve|pool/i);
  assert.equal(button(), null, "changing wallets drops withdrawal rights");

  quote = { accrued: 3_000_000_000n, claimed: 2_000_000_000n, outstanding: 1_000_000_000n };
  pool = { accrued: 2_000_000_000n, claimed: 1_000_000_000n, outstanding: 1_000_000_000n };
  poolMeme = { accrued: 8_000_000_000n, claimed: 5_000_000_000n, outstanding: 3_000_000_000n };
  await act(async () => { await client.invalidateQueries({ queryKey: ["blast", "public", "creator-fees"] }); });
  await waitFor(() => totals()[0] === "Available2 SUI3 TEST", "aggregate rewards after refresh");
  assert.deepEqual(totals(), ["Available2 SUI3 TEST", "Total claimed3 SUI5 TEST"]);
  assert.doesNotMatch(panel()?.textContent ?? "", /curve|pool/i);
  await render("recipient");
  await waitFor(() => poolAction()?.textContent === "Claim 2 SUI + 3 TEST", "both ledgers summed in one Claim");
  assert.equal(button(), poolAction());
  assert.equal(panel()?.querySelectorAll("[data-claim]").length, 1, "one transaction, one button");
  quote = { ...quote, claimed: quote.accrued, outstanding: 0n };
  pool = { ...pool, claimed: pool.accrued, outstanding: 0n };
  await act(async () => { await client.invalidateQueries({ queryKey: ["blast", "public", "creator-fees"] }); });
  await waitFor(() => poolAction()?.textContent === "Claim 3 TEST", "only meme fees remain");
  assert.deepEqual(totals(), ["Available3 TEST", "Total claimed5 SUI5 TEST"]);
  // Once the pool is empty, the curve's fees are claimed alone: that claim needs no vault.
  quote = { accrued: 4_000_000_000n, claimed: 3_000_000_000n, outstanding: 1_000_000_000n };
  poolMeme = { ...poolMeme, claimed: poolMeme.accrued, outstanding: 0n };
  await act(async () => { await client.invalidateQueries({ queryKey: ["blast", "public", "creator-fees"] }); });
  await waitFor(() => panel()?.querySelector('[data-claim="claim_launch_fees"]')?.textContent === "Claim 1 SUI", "curve-only claim once the pool is empty");
  assert.equal(poolAction(), null);
  // Hidden balances cover the creator's own fees, on the card and its button. To anyone else they are the coin's public figure.
  document.body.setAttribute("data-blast-ui", "");
  t.after(() => { setShellPref("amountsHidden", false); document.body.removeAttribute("data-blast-ui"); });
  await act(async () => setShellPref("amountsHidden", true));
  await act(async () => settleQueries(client));
  assert.ok(quoteRow()?.includes(HIDDEN_AMOUNT));
  assert.equal(button()?.textContent, "Claim fees");
  await render("launcher");
  await waitFor(() => quoteRow() === "1 SUI", "the coin's fees in sight of another account");
  await render();
  assert.equal(quoteRow(), "1 SUI");
  assert.equal(button(), null);
});


test("presale rewards distinguish holder reserves from a residual creator balance", async () => {
  const { VaultRewards } = await import("#web/components/blast-ui/blocks/coin/VaultRewards.tsx");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const sale = { symbol: "NOGAS", quote_symbol: "USDSUI", sale_decimals: 9, quote_decimals: 6 };
  const vault = { creator: 0n, holders: 10000n, ownerMeme: 500n, ownerQuote: 15969n, rewardsMeme: 114056336922934n, rewardsQuote: 1344798n };
  const text = (node: ReactElement) => {
    const drawn = document.createElement("div");
    drawn.innerHTML = renderToStaticMarkup(node);
    return wordsOf(drawn);
  };
  const holders = text(<VaultRewards sale={sale} vault={vault} />);
  assert.match(holders, /^Holder rewards100% of feesTo pay out1\.34 USDSUI114,056\.33 NOGASHow payouts work/);
  // A creator without a share keeps only dust; it waits behind the payout details.
  assert.doesNotMatch(holders, /Creator|Total claimed/);
  assert.match(text(<VaultRewards sale={sale} vault={{ ...vault, creator: 5000n, holders: 5000n }} />),
    /50% of feesTo pay out.*Creator available0\.01596 USDSUI/);
});

test("recent traders rank only fully priced volume from both directions", async () => {
  const { rankPoolTraders } = await import("#web/components/blast-ui/blocks/coin/pool-traders.ts");
  const side = (usd: string, usd_complete = true) => ({
    count: 1, tokens: null, latest_ms: 10,
    amounts: [{ quote_type: SUI_COIN_TYPE, quote_symbol: "SUI", quote_decimals: 9, atoms: "1", usd, usd_complete }],
  });
  const actor = { type: "address", address: capOwner, short: "0x0000…0002" } as const;
  const trade = { key: "a", actor, followers: null, latest_ms: 10, latest_kind: "trade_buy" as const,
    buys: side("10"), sells: null, commits: null, claims: null, events_total: 1 };
  const rows = rankPoolTraders([trade, { ...trade, key: "b", buys: side("8"), sells: side("3") },
    { ...trade, key: "c", buys: side("100", false) }]);
  assert.deepEqual(rows.map(row => [row.key, row.count]), [["b", 2], ["a", 1]]);
});

test("listed wallets combine priced buys and sells, ignoring unidentified and unpriced swaps", async () => {
  const { rankPoolSwaps } = await import("#web/components/blast-ui/blocks/coin/pool-traders.ts");
  const swap = { actor: capOwner, kind: "venue_buy", usd: "7.5" };
  assert.deepEqual(rankPoolSwaps([]), []);
  assert.deepEqual(rankPoolSwaps([{ ...swap, usd: null }]), []);
  const unpriced = { ...swap, kind: "venue_sell", usd: null };
  assert.deepEqual(rankPoolSwaps([swap, unpriced]), []);
  assert.deepEqual(rankPoolSwaps([unpriced, swap]), []);
  const rows = rankPoolSwaps([swap, { ...swap, kind: "venue_sell", usd: "2.6" },
    { ...swap, actor: "0x" + "1".repeat(64), usd: "10" }, { ...swap, actor: null }, { ...swap, actor: launchId, usd: "0" }]);
  assert.deepEqual(rows.map(row => [row.count, row.bought.n, row.sold.n, row.total.n, row.total.scale]),
    [[2, 75n, 26n, 101n, 1], [1, 10n, 0n, 10n, 0]]);
});

test("listed trader volume uses the swap's own quote and only falls back to a stable at par", async () => {
  const { executionUsd } = await import("#web/components/launchpad/chart/last-trade-usd.ts");
  const { CREATE_QUOTE_TYPE, parQuoteTypes } = await import("@blast/core/web/contracts/create.ts");
  const paid = { n: 314n, scale: 2 };
  assert.equal(executionUsd("2.89", CREATE_QUOTE_TYPE, paid), "2.89");
  for (const stable of parQuoteTypes()) assert.equal(executionUsd(undefined, stable, paid), "3.14", stable);
  assert.equal(executionUsd(undefined, SUI_COIN_TYPE, paid), null);
});

test("the creator, and only the creator, edits the coin's links from the card", async (t) => {
  const observer = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class extends observer {
    constructor(callback: IntersectionObserverCallback) {
      super(callback);
      queueMicrotask(() => callback([{ isIntersecting: true } as IntersectionObserverEntry], this));
    }
  };
  t.after(() => { globalThis.IntersectionObserver = observer; });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = createTestQueryClient();
  let refreshed = 0;
  const saved: unknown[] = [];
  const linkGates: (string | null)[] = [];
  let linkReads = 0;
  let links = { launch_id: launchId, site: "https://x69.example", x_handle: "x69", telegram: "", docs_url: "", audit_url: "" };
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const path = new URL(input, "http://localhost").pathname;
    const account = new Headers(init.headers).get("authorization");
    if (path === "/api/social/me/creator-caps") linkGates.push(account);
    if (account !== "Bearer recipient") return Response.json({ error: { code: "not_creator_recipient" } }, { status: 403 });
    if (path === "/api/social/me/creator-caps") return Response.json({ launch_id: launchId, claimant: capOwner });
    if (path !== "/api/social/me/creator-links") return Response.json({ error: { code: "not_found" } }, { status: 404 });
    linkReads += init.method === "PUT" ? 0 : 1;
    if (init.method === "PUT") {
      const body = JSON.parse(String(init.body));
      saved.push(body);
      links = { ...links, ...body, site: `https://${body.site}` };
    }
    return Response.json(links);
  });
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  const router = { bfcacheId: "test", push() {}, replace() {}, back() {}, forward() {}, prefetch() {}, hmrRefresh() {}, refresh() { refreshed += 1; } };
  async function render(account: "launcher" | "recipient") {
    await act(async () => root.render(
      <AppRouterContext.Provider value={router}>
        <QueryProvider client={client}>
          <SocialViewerProvider signedIn sessionIdentity={account} getAccessToken={async () => account}>
            <ShellActionsProvider>
              <FeedOverlaysProvider value={{ claimPath: async () => ({ status: "confirmed", digest: "1".repeat(32) }) }}>
                <PortalHost value={container}>
                  <CreatorFees launch={{ launchId, name: "Test" }} recipientPending capId={null} expected={null}
                    units={{ symbol: "TEST", memeDecimals: 9, quoteSymbol: "SUI", quoteDecimals: 9, quoteType: SUI_COIN_TYPE }} />
                </PortalHost>
              </FeedOverlaysProvider>
            </ShellActionsProvider>
          </SocialViewerProvider>
        </QueryProvider>
      </AppRouterContext.Provider>,
    ));
    await act(async () => settleQueries(client));
  }
  const trigger = () => container.querySelector<HTMLButtonElement>('button[aria-label="Edit coin links"]');

  await render("launcher");
  assert.equal(trigger(), null, "someone who can't claim sees no links editor");
  assert.deepEqual([linkGates, linkReads], [["Bearer launcher"], 0], "only the card's claim check runs for them");

  await render("recipient");
  await waitFor(trigger, "the creator's links button");
  await act(async () => {
    const open = trigger()!;
    open.dispatchEvent(testEvent("pointerdown", { button: 0, pointerType: "mouse" }));
    open.dispatchEvent(testEvent("mousedown", { button: 0 }));
    open.dispatchEvent(testEvent("pointerup", { button: 0, pointerType: "mouse" }));
    open.dispatchEvent(testEvent("mouseup", { button: 0 }));
    open.dispatchEvent(testEvent("click", { button: 0, detail: 1 } as never));
  });
  // The form starts from the stored links, without the scheme.
  const site = await waitFor(() => [...document.querySelectorAll<HTMLInputElement>("input")].find((field) => field.value === "x69.example"), "the stored website");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(site, "x69.fun");
    site.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => site.form!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
  await act(async () => settleQueries(client));
  await waitFor(() => saved.length === 1, "the save");
  assert.deepEqual(saved[0], { launch_id: launchId, site: "x69.fun", x_handle: "x69", telegram: "", docs_url: "", audit_url: "" });
  assert.equal(refreshed, 1, "the page rereads its links");
});

// Fails if hidden balances leave the creator's own fees in sight anywhere, or cover them for somebody else.
test("the creator's own money hides in the Fees tab and the rewards card, and while a read cannot tell", async (t) => {
  const { CoinFeeTotals } = await import("./CreatorFees.tsx");
  const { SaleRewards } = await import("#web/components/presale-pages/SaleRewards.tsx");
  const { SocialAccountContext } = await import("#web/components/social/use-social-account.ts");
  const { queryKeys } = await import("#web/lib/query/keys.ts");
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const client = createTestQueryClient({ queries: { gcTime: 60_000 } });
  document.body.setAttribute("data-blast-ui", "");
  const coinType = "0x2::test::TEST";
  const chain = globalThis as typeof globalThis & { readFeeTestRewards?: () => unknown };
  const none = { accrued: 0n, outstanding: 0n, claimed: 0n };
  const earned = (accrued: bigint) => ({ meme: none, quote: { accrued, outstanding: accrued, claimed: 0n } });
  chain.readFeeTestRewards = async () => ({ status: "fresh", provenance: { checkpoint: 100 }, data: { kind: "answer", value: {
    launchId, coin: coinType, quote: SUI_COIN_TYPE, creator: earned(4_000_000_000n), protocol: earned(6_000_000_000n), partner: null, vault: null,
  } } });
  let broken = false;
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const path = new URL(input, "http://localhost").pathname;
    const recipient = new Headers(init?.headers).get("authorization") === "Bearer recipient";
    if (path === "/api/social/me/wallet") return Response.json({ address: recipient ? capOwner : normalizeSuiAddress("0x1"), signer: "privy", fee: "sponsored", coins: null, as_of_ms: 1 });
    if (broken) return Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
    if (path.startsWith("/api/launchpad/creator-caps/")) return Response.json({ owner: capOwner });
    return recipient ? Response.json({ launch_id: launchId, claimant: capOwner }) : Response.json({ error: { code: "not_creator_recipient" } }, { status: 403 });
  });
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    setShellPref("amountsHidden", false);
    document.body.removeAttribute("data-blast-ui");
    delete chain.readFeeTestRewards;
  });
  await act(async () => setShellPref("amountsHidden", true));

  const units = { coinType, symbol: "TEST", memeDecimals: 9, quoteSymbol: "SUI", quoteDecimals: 9, quoteType: SUI_COIN_TYPE };
  type Rights = Readonly<{ recipientPending: boolean; capId?: string | null }>;
  async function feesTab(account: "launcher" | "recipient" | null, rights: Rights) {
    await act(async () => root.render(
      <QueryProvider client={client}>
        <SocialViewerProvider signedIn={!!account} sessionIdentity={account ?? undefined} getAccessToken={async () => account}>
          <CoinFeeTotals launchId={launchId} expected={null} units={units} graduated={false} {...rights} />
        </SocialViewerProvider>
      </QueryProvider>,
    ));
    await act(async () => settleQueries(client));
    const text = container.textContent;
    assert.match(text, /40%/, "the split is public");
    const shown = text.includes("4 SUI") && text.includes("10 SUI");
    assert.notEqual(shown, text.includes(HIDDEN_AMOUNT));
    return shown;
  }
  const unclaimed = { recipientPending: true, capId: null };
  const claimed = { recipientPending: false, capId: normalizeSuiAddress("0x4") };
  assert.equal(await feesTab(null, unclaimed), true, "a visitor sees what the coin earns");
  assert.equal(await feesTab("launcher", unclaimed), true, "so does another account");
  assert.equal(await feesTab("recipient", unclaimed), false, "the creator to come");
  assert.equal(await feesTab("recipient", claimed), false, "the creator who claimed");
  assert.equal(await feesTab("launcher", claimed), true);
  assert.equal(await feesTab("launcher", { recipientPending: false }), false, "the launch is not read, so nobody can say");
  broken = true;
  client.clear();
  assert.equal(await feesTab("launcher", unclaimed), false, "a failed eligibility read says nothing");
  assert.equal(await feesTab("launcher", claimed), false, "nor does a failed read of the cap's owner");

  const sale = { presale_id: "0x5", sale_token: coinType, quote_type: SUI_COIN_TYPE, symbol: "TEST", sale_decimals: 9, quote_symbol: "SUI", quote_decimals: 9 };
  client.setQueryData([...queryKeys.public, "presale-vault", sale.presale_id, sale.sale_token, sale.quote_type],
    { creator: 5000n, holders: 5000n, ownerMeme: 0n, ownerQuote: 2_000_000_000n, rewardsMeme: 0n, rewardsQuote: 7_000_000_000n });
  type Source = NonNullable<Parameters<typeof SaleRewards>[0]["source"]>;
  const source = { presale: sale, creator: { wallet: capOwner, account: null } } as unknown as Source;
  const viewer = (status: string, wallet?: string) => ({ status, account: wallet ? { callsign: "kai", wallets: [{ address: wallet }] } : null }) as unknown as Parameters<typeof SocialAccountContext>[0]["value"];
  async function creatorRow(value: ReturnType<typeof viewer>) {
    await act(async () => root.render(<QueryProvider client={client}><SocialAccountContext value={value}>
      <SaleRewards coinType={coinType} source={source} />
    </SocialAccountContext></QueryProvider>));
    const [holders, creator] = [...container.querySelectorAll("dl > div")].map((row) => row.textContent);
    assert.equal(holders, "To pay out7 SUI", "what holders are paid is public");
    return creator;
  }
  const dots = `Creator available${HIDDEN_AMOUNT} SUI`;
  assert.equal(await creatorRow(viewer("ready", capOwner)), dots);
  assert.equal(await creatorRow(viewer("loading")), dots);
  assert.equal(await creatorRow(viewer("ready", normalizeSuiAddress("0x1"))), "Creator available2 SUI");
  assert.equal(await creatorRow(viewer("signed_out")), "Creator available2 SUI");
});
