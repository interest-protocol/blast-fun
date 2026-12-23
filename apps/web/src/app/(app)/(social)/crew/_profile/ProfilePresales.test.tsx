import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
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

const down = () => Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
const names = (address: string | null) => () => Response.json({ address, signer: "privy", fee: "sponsored", coins: null, as_of_ms: 1 });

/** The owner's Backed tab, with what the server says about their wallet and every presales read it got. */
async function backed(t: TestContext, wallet: () => Response, overlays = {}) {
  const server = { wallet, presales: [] as string[] };
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "https://blast.test");
    if (url.pathname.endsWith("/me/presales")) {
      server.presales.push(url.search);
      return down();
    }
    assert.match(url.pathname, /\/me\/wallet/);
    return server.wallet();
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
  return { host, server };
}

for (const [when, overlays] of [["with claims", { claimPath }], ["without claims", {}]] as const) test(`Backed ${when} never shows every wallet's presales as the active wallet's`, async (t) => {
  const { host, server } = await backed(t, down, overlays);
  await waitFor(() => /Your wallet could not load/.test(host.textContent!), "the wallet's failure", 5_000);
  assert.equal(server.presales.length, 0, "no presale is read without its wallet");
  server.wallet = names(WALLET);
  await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Try again")!.click(); });
  await waitFor(() => server.presales.length > 0, "the presales read", 5_000);
  assert.ok(server.presales.every(search => search.includes(WALLET)), "read for that wallet alone");
});

test("an account without a wallet is asked for one, never told it backed nothing", async (t) => {
  const { host, server } = await backed(t, names(null));
  await waitFor(() => /Connect a wallet/.test(host.textContent!), "the missing wallet", 5_000);
  assert.deepEqual(server.presales, []);
});
