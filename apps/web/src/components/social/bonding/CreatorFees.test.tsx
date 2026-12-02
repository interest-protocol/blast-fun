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
  if (context.parentURL?.endsWith("/bonding/CreatorFees.tsx")) {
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
  let quote = { outstanding: 2_000_000_000n, claimed: 0n };
  const chain = globalThis as typeof globalThis & {
    readFeeTestRewards?: () => unknown;
  };
  chain.readFeeTestRewards = async () => ({ status, data: { kind: "accepted", value: {
    creator: { meme: { outstanding: 0n, claimed: 0n }, quote },
  } } });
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
      claimed = true;
      owner = capOwner;
    } else {
      quote = { claimed: quote.outstanding, outstanding: 0n };
    }
    return { status: "confirmed", digest: "1".repeat(32) };
  };
  const router = { bfcacheId: "test", push() {}, replace() {}, back() {}, forward() {}, prefetch() {}, hmrRefresh() {}, refresh() { refreshed += 1; } };
  const panel = () => container.querySelector('section[aria-label="Creator fees"]');
  const button = () => panel()?.querySelector("button");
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

  await render();
  assert.equal(panel(), null);
  assert.equal(eligibilityReads, 0);
  await render("launcher");
  assert.equal(panel(), null);
  await render("recipient");
  assert.equal(button()?.textContent, "Set up wallet");
  await act(async () => button()?.click());
  assert.equal(fundOpens, 1);
  await act(async () => [...(panel()?.querySelectorAll("button") ?? [])].find((action) => action.textContent === "Check again")?.click());
  await waitFor(() => button()?.textContent === "Claim rights", "claim after the Blast wallet is ready");
  await act(async () => button()?.click());
  await waitFor(() => refreshed === 1, "the coin page refresh after claiming");
  assert.deepEqual(actions, ["claim_creator_caps"]);

  await render("launcher");
  assert.equal(panel(), null);
  status = "stale";
  await render("recipient");
  assert.equal(panel()?.querySelector('[role="alert"]')?.textContent, "Fees unavailableTry again");
  assert.equal(button()?.textContent, "Try again");
  status = "fresh";
  await act(async () => button()?.click());
  await waitFor(() => button()?.textContent === "Withdraw fees", "the fresh balance after retry");
  assert.equal(panel()?.querySelector('[title="SUI"]')?.textContent?.trim(), "2 SUI");
  await act(async () => button()?.click());
  await waitFor(() => button()?.disabled, "the withdrawn balance to disable withdrawals");
  assert.deepEqual(actions, ["claim_creator_caps", "claim_launch_fees"]);
  assert.equal(panel()?.querySelector('[title="SUI"]')?.textContent?.trim(), "0 SUI");
});
