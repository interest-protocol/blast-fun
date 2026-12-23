import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, waitFor } from "../../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { FeedOverlaysProvider } = await import("#web/components/social/feed-ui/shell-bridge.tsx");
const { default: ProfilePresales } = await import("./ProfilePresales.tsx");

const WALLET = "0x" + "a".repeat(64);
const claimPath = Object.assign(async () => assert.fail("nothing is claimed here"), { requiresWallet: true, kinds: [] });

for (const [when, overlays] of [["with claims", { claimPath }], ["without claims", {}]] as const) test(`Backed ${when} never shows every wallet's presales as the active wallet's`, async (t) => {
  let walletDown = true;
  const presales: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "https://blast.test");
    if (url.pathname.endsWith("/me/presales")) {
      presales.push(url.search);
      return Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
    }
    assert.match(url.pathname, /\/me\/wallet/);
    return walletDown ? Response.json({ error: { code: "service_unavailable" } }, { status: 503 })
      : Response.json({ address: WALLET, signer: "privy", fee: "sponsored", coins: null, as_of_ms: 1 });
  });
  const client = createTestQueryClient();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); host.remove(); });
  await act(async () => root.render(
    <QueryProvider client={client}><SocialViewerProvider signedIn callsign="kai" getAccessToken={async () => "token"}>
      <ToastProvider><FeedOverlaysProvider value={overlays}><ProfilePresales callsign="kai" nowMs={0} /></FeedOverlaysProvider></ToastProvider>
    </SocialViewerProvider></QueryProvider>,
  ));
  await waitFor(() => /Your wallet could not load/.test(host.textContent!), "the wallet's failure", 5_000);
  assert.deepEqual(presales, [], "no presale is read without its wallet");
  walletDown = false;
  await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Try again")!.click(); });
  await waitFor(() => presales.length > 0, "the presales read", 5_000);
  assert.ok(presales.every(search => search.includes(WALLET)), "read for that wallet alone");
});
