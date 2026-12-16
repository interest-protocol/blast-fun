import assert from "node:assert/strict";
import test from "node:test";
import type { ToastOptions } from "#web/components/blast-ui/Toasts.tsx";
import type { ClaimPath } from "../claim/claims.ts";
import { createTestQueryClient, settleQueries, withQueryClient } from "#web/lib/query/test-client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { ToastRoute } = await import("#web/components/blast-ui/Toasts.tsx");
const { KitButton } = await import("#web/components/blast-ui/kit/KitButton.tsx");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { FeedOverlaysProvider, useShellClaimPath } = await import("../feed-ui/shell-bridge.tsx");
const { useClaimsController } = await import("../claim/use-claims.tsx");
const { creatorCapsClaimTarget } = await import("../claim/claims.ts");
const { CreatorCapAlerts, useCreatorCapNotices } = await import("./creator-cap-notices.ts");

test("a new X assignment without a wallet opens Claims once, stays private across sessions and clears on settlement", async (t) => {
  const client = createTestQueryClient();
  const element = document.createElement("div");
  const root = createRoot(element);
  const notices: ToastOptions[] = [];
  const paths: string[] = [];
  const launchId = "0x" + "ab".repeat(32);
  const coin = launchId + "::joey::JOEY";
  const claimPath: ClaimPath = async () => ({ status: "confirmed", digest: "1".repeat(32) });
  const noop = () => {};
  const router = { bfcacheId: "test", push: (href: string) => paths.push(href), replace: noop, back: noop, forward: noop, prefetch: noop, hmrRefresh: noop, refresh: noop };
  let match = false;
  let checks = 0;
  let holdPeek: Promise<Response> | undefined;
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input, window.location.origin);
    assert.equal(init.method, "GET");
    if (url.pathname.endsWith("/wallet")) return Response.json({ address: null, signer: "privy", fee: "sponsored", coins: null, as_of_ms: 1 });
    if (url.search === "?peek=1") return holdPeek ?? Response.json({ account_commitment: null, check_assignments: match });
    assert.equal(url.search, "?inbox=1");
    checks++;
    return Response.json({ assigned: [{ launchId, coin, symbol: "JOEY", iconUrl: null }], next: null });
  });
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  function Inbox({ account }: { account: string }) {
    const { coins, setup, pending } = useCreatorCapNotices(account, true);
    const claims = useClaimsController(useShellClaimPath());
    return <KitButton onClick={() => claims.run(creatorCapsClaimTarget({ launchId, name: "JOEY" }))}>
      {setup && coins.length ? coins[0]?.symbol : pending ? "Checking" : "Empty"}
    </KitButton>;
  }
  window.history.pushState(null, "", "/@nova#history");
  const settle = async () => {
    for (let i = 0; i < 4; i++) await act(async () => settleQueries(client));
  };
  const render = async (session: string, visit = 1) => {
    await act(async () => root.render(withQueryClient(client,
      <AppRouterContext.Provider value={router}>
        <SocialViewerProvider callsign="nova" signedIn sessionIdentity={session} getAccessToken={async () => session}>
          <ToastRoute show={(_, options) => notices.push(options ?? {})}>
            <FeedOverlaysProvider value={{ claimPath }}>
              <CreatorCapAlerts accountId="nova" callsign="nova" />
              <Inbox account="nova" key={visit} />
            </FeedOverlaysProvider>
          </ToastRoute>
        </SocialViewerProvider>
      </AppRouterContext.Provider>,
    )));
    if (!holdPeek) await settle();
  };
  await render("linked");
  assert.equal(checks, 0);
  assert.equal(element.textContent, "Empty");
  // Returning with a cached empty result must wait for this visit's assignment check.
  const peek = Promise.withResolvers<Response>();
  holdPeek = peek.promise;
  await render("linked", 2);
  assert.equal(element.textContent, "Checking");
  holdPeek = undefined;
  peek.resolve(Response.json({ account_commitment: null, check_assignments: false }));
  await settle();
  assert.equal(element.textContent, "Empty");
  match = true;
  const refresh = async () => {
    await act(async () => { await client.invalidateQueries({ queryKey: queryKeys.me.creatorNoticeRoot() }); });
    await settle();
  };
  await refresh();
  assert.equal(element.textContent, "JOEY");
  assert.equal(notices.length, 1);
  notices[0]?.action?.onClick();
  assert.equal(window.location.hash, "#claims");
  assert.deepEqual(paths, []);
  await refresh();
  assert.equal(notices.length, 1);
  await act(async () => element.querySelector("button")?.click());
  await refresh();
  assert.equal(element.textContent, "Empty");
  match = false;
  await render("different");
  assert.equal(element.textContent, "Empty");
});
