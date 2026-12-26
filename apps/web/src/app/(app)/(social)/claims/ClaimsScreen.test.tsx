import assert from "node:assert/strict";
import test from "node:test";

import type { SocialMeAccount } from "@blast/core/modules/social/contracts/me.ts";
import type { ClaimPath } from "#web/components/social/claim/claims.ts";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { FeedOverlaysProvider } = await import("#web/components/social/feed-ui/shell-bridge.tsx");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { SocialAccountContext } = await import("#web/components/social/use-social-account.ts");
const { showWallet, useWallet } = await import("#web/components/social/app-home/wallet/wallet-store.ts");
const { ClaimsScreen } = await import("./ClaimsScreen.tsx");

const ME: SocialMeAccount = {
  account_id: "me", kind: "new", callsign: "jose", display_name: null, avatar_url: null, x_handle: null, verified: false,
  onboarding: { shown: true, completed: true }, privacy: "public", sharing_since_ms: null, wallets: [],
};
const LAUNCH = `0x${"ab".repeat(32)}`;

test("Set up, for creator rights without a wallet to hold them, opens the one wallet's Deposit", async (t) => {
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "https://blast.test");
    if (url.pathname === "/api/social/me/wallet") return Response.json({ address: null, signer: "privy", fee: "sponsored", coins: null, as_of_ms: 1 });
    if (url.search === "?peek=1") return Response.json({ account_commitment: null, check_assignments: true });
    if (url.search === "?inbox=1") return Response.json({ assigned: [{ launchId: LAUNCH, coin: `${LAUNCH}::joey::JOEY`, symbol: "JOEY", iconUrl: null }], next: null });
    return Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
  });
  const claimPath: ClaimPath = async () => ({ status: "confirmed", digest: "1".repeat(32) });
  const client = createTestQueryClient();
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => { showWallet(null); root.unmount(); });
    client.clear();
    container.remove();
  });
  const router = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
  const Open = () => <output>{String(useWallet().view)}</output>;
  await act(async () => root.render(withQueryClient(client,
    <AppRouterContext value={router}>
      <SocialViewerProvider callsign="jose" getAccessToken={async () => "token"} signedIn>
        <SocialAccountContext value={{ status: "ready", account: ME, refresh() {} }}>
          <ToastProvider><FeedOverlaysProvider value={{ claimPath }}><ClaimsScreen nowMs={Date.now()} /><Open /></FeedOverlaysProvider></ToastProvider>
        </SocialAccountContext>
      </SocialViewerProvider>
    </AppRouterContext>)));
  const setUp = () => container.querySelector<HTMLButtonElement>('[aria-label^="Set up your wallet to claim"]');
  await waitFor(setUp, "the row's Set up", 10_000);
  assert.equal(container.querySelector("output")!.textContent, "null");
  await act(async () => setUp()!.click());
  assert.equal(container.querySelector("output")!.textContent, "deposit");
});
