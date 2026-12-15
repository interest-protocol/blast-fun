import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import { normalizeSuiAddress } from "@mysten/sui/utils";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { ClaimPath } from "#web/components/social/claim/claims.ts";
import { createTestQueryClient, settleQueries } from "#web/lib/query/test-client.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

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
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { ShellActionsProvider, useShellAction } = await import("#web/components/blast-ui/shell-actions.tsx");
const { FeedOverlaysProvider } = await import("#web/components/social/feed-ui/shell-bridge.tsx");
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
  let fundOpens = 0;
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
    await act(async () => root.unmount());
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
    } else if (target.kind === "claim_launch_lp_fees" && pool) {
      pool = { ...pool, claimed: pool.accrued, outstanding: 0n };
    } else {
      quote = { ...quote, claimed: quote.outstanding, outstanding: 0n };
    }
    return { status: "confirmed", digest: "1".repeat(32) };
  };
  const router = { bfcacheId: "test", push() {}, replace() {}, back() {}, forward() {}, prefetch() {}, hmrRefresh() {}, refresh() { refreshed += 1; } };
  const panel = () => container.querySelector('section[aria-label="Creator fees"]');
  const button = () => panel()?.querySelector<HTMLButtonElement>("button:not([aria-expanded])");
  function Fund() {
    useShellAction("openFund", () => {
      fundOpens += 1;
      walletReady = true;
    });
    return null;
  }
  async function render(account?: "launcher" | "recipient") {
    await act(async () => root.render(
      <AppRouterContext.Provider value={router}>
        <QueryProvider client={client}>
          <SocialViewerProvider signedIn={!!account} sessionIdentity={account} getAccessToken={async () => account ?? null}>
            <ShellActionsProvider>
              <Fund />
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

  const totals = () => [...(panel()?.querySelectorAll("dl > div") ?? [])].map(row => row.textContent);
  const quoteRow = () => panel()?.querySelector("dl > div:first-child dd")?.textContent;
  const details = () => panel()?.querySelector<HTMLButtonElement>("button[aria-expanded]");
  await render();
  assert.equal(feeReads, 0, "the ledger adds no requests above the chart");
  await act(async () => inView(true));
  await act(async () => settleQueries(client));
  assert.equal(quoteRow(), "2 SUI");
  assert.equal(button(), null);
  await act(async () => details()?.click());
  assert.deepEqual(totals(), ["Total earned2 SUI", "Total claimed0 SUI", "Available2 SUI"]);
  assert.equal(panel()?.querySelector('[aria-label="Edit coin details"]'), null);
  await act(async () => details()?.click());
  assert.equal(eligibilityReads, 0);
  await render("launcher");
  assert.equal(button(), null);
  assert.equal(quoteRow(), "2 SUI");
  await render("recipient");
  assert.equal(feeReads, 1, "wallet changes reuse public figures");
  assert.equal(button()?.textContent, "Set up wallet");
  await act(async () => button()?.click());
  assert.equal(fundOpens, 1);
  await act(async () => [...(panel()?.querySelectorAll("button") ?? [])].find((action) => action.textContent === "Check again")?.click());
  await waitFor(() => button()?.textContent === "Claim creator caps", "claim after the Blast wallet is ready");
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
  await waitFor(() => button()?.disabled && totals()[1] === "Total claimed2 SUI", "the withdrawn balance to settle and disable withdrawals");
  assert.deepEqual(actions, ["claim_creator_caps", "claim_launch_fees"]);
  assert.equal(quoteRow(), "2 SUI");
  pool = { accrued: 1_000_000_000n, claimed: 0n, outstanding: 1_000_000_000n };
  await act(async () => { await client.invalidateQueries({ queryKey: ["blast", "public", "creator-fees"] }); });
  const poolAction = () => panel()?.querySelector<HTMLButtonElement>('[data-claim="claim_launch_lp_fees"]');
  await waitFor(() => poolAction()?.textContent === "Claim 1 SUI", "pool claim after graduation");
  assert.deepEqual(totals(), ["Total earned3 SUI", "Total claimed2 SUI"]);
  assert.equal(button(), poolAction(), "omit the empty source when only one withdrawal is available");
  await act(async () => poolAction()?.click());
  await waitFor(() => panel()?.querySelectorAll("button:disabled").length === 1 && totals()[1] === "Total claimed3 SUI", "pool claim settles");
  assert.deepEqual(actions, ["claim_creator_caps", "claim_launch_fees", "claim_launch_lp_fees"]);
  await render("launcher");
  assert.deepEqual(totals(), ["Total earned3 SUI", "Total claimed3 SUI"]);
  await act(async () => details()?.click());
  assert.equal(details()?.getAttribute("aria-expanded"), "true");
  assert.deepEqual(totals(), ["Total earned3 SUI", "Total claimed3 SUI", "Available0 SUI"]);
  assert.doesNotMatch(panel()?.textContent ?? "", /curve|pool/i);
  await act(async () => details()?.click());
  assert.equal(details()?.getAttribute("aria-expanded"), "false");
  assert.equal(button(), null, "changing wallets drops withdrawal rights");

  quote = { accrued: 3_000_000_000n, claimed: 2_000_000_000n, outstanding: 1_000_000_000n };
  pool = { accrued: 2_000_000_000n, claimed: 1_000_000_000n, outstanding: 1_000_000_000n };
  poolMeme = { accrued: 8_000_000_000n, claimed: 5_000_000_000n, outstanding: 3_000_000_000n };
  await act(async () => { await client.invalidateQueries({ queryKey: ["blast", "public", "creator-fees"] }); });
  await waitFor(() => totals()[0] === "Total earned5 SUI8 TEST", "aggregate rewards after refresh");
  assert.deepEqual(totals(), ["Total earned5 SUI8 TEST", "Total claimed3 SUI5 TEST"]);
  await act(async () => details()?.click());
  assert.equal(totals()[2], "Available2 SUI3 TEST");
  assert.doesNotMatch(panel()?.textContent ?? "", /curve|pool/i);
  await render("recipient");
  await waitFor(() => poolAction()?.textContent === "Claim 1 SUI + 3 TEST from pool", "both separate transactions");
  assert.equal(button()?.textContent, "Claim 1 SUI from curve");
  await render();
  assert.equal(button(), null);
});
