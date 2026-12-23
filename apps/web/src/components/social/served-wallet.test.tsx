import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";

import { READY_PORTFOLIO } from "#web/test/fixtures/social/ready-portfolio.ts";
import { waitFor } from "#web/test/fixtures/social/test-dom.ts";
import { createTestQueryClient } from "#web/lib/query/test-client.ts";
import { QueryProvider } from "#web/lib/query/provider.tsx";

type Auth = { ready: boolean; authenticated: boolean; user: { id: string; linkedAccounts: [] } | null; getAccessToken: () => Promise<string | null>; logout: () => Promise<void> };
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/privy-session.ts")) {
      return { shortCircuit: true, url: "data:text/javascript,export const usePrivySession=()=>globalThis.t013Privy;" };
    }
    return nextResolve(specifier, context);
  },
});
const { SocialSession } = await import("./SocialSession");
const { portfolioQuery } = await import("./queries");
const { useServedBalance } = await import("./use-served-balance");
const { useSocialViewer } = await import("./SignInGate");
const { useHomeWalletPortfolio } = await import("./app-home/use-trading-portfolio");
const { PORTFOLIO_LOADING } = await import("#web/components/blast-ui/portfolio.ts");

const DID = "did:privy:own";
const OWN = `0x${"a".repeat(64)}`;
const account = (id: number, address: string) => ({
  account_id: `00000000-0000-4000-8000-00000000000${id}`, kind: "new" as const, callsign: "pilot", display_name: null, avatar_url: null, x_handle: null,
  verified: false, onboarding: { shown: true, completed: true }, privacy: "private" as const, sharing_since_ms: null, wallets: [{ kind: "embedded" as const, address, linked_at_ms: 1 }],
});
const served = () => ({ did: DID, address: OWN, portfolio: READY_PORTFOLIO, readAtMs: Date.now() });

/** The page as the browser gets it: hydrated from the server's HTML while the sign-in service still starts. */
async function openPage(t: test.TestContext, read: Promise<ReturnType<typeof served> | null>, logout = async () => undefined as void) {
  const dom = new JSDOM('<div id="mount"></div>', { url: "https://blast.test" });
  const auth: Auth = { ready: false, authenticated: false, user: null, getAccessToken: async () => auth.user?.id ?? null, logout };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true, t013Privy: auth });
  const reads: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "https://blast.test");
    if (url.pathname === "/api/social/me") return Response.json({ account: account(2, `0x${"b".repeat(64)}`) });
    if (url.pathname !== "/api/social/me/portfolio") return Response.json({});
    reads.push(url.searchParams.get("wallet") ?? "");
    return Response.json({ ...READY_PORTFOLIO, balances: { ...READY_PORTFOLIO.balances!, sui: { atoms: "1", usd: "0.00" } } });
  });
  const page = { shown: null as string | null, live: null as string | null, viewer: null as ReturnType<typeof useSocialViewer> | null };
  /** Every figure either source ever put on the page, so a figure that flashes for one render still counts. */
  const seen: string[] = [];
  function Header() {
    const { address, portfolio } = useHomeWalletPortfolio();
    const pending = useServedBalance(portfolio ? { status: "ready", summary: { total_usd: 0, today: null } } : PORTFOLIO_LOADING, address);
    const viewer = useSocialViewer();
    page.viewer = viewer;
    page.shown = pending?.balances?.sui ?? null;
    page.live = portfolio?.balances?.sui.atoms ?? null;
    seen.push(page.live ?? page.shown ?? "none");
    return <i>{page.live ?? page.shown ?? "loading"}</i>;
  }
  const client = createTestQueryClient({ queries: { gcTime: Number.POSITIVE_INFINITY } });
  const seed = { did: DID, expiresAtMs: Date.now() + 60_000, account: account(1, OWN) };
  const tree = () => <QueryProvider client={client}><SocialSession accountSeed={seed} servedWallet={read}><Header /></SocialSession></QueryProvider>;
  const mount = document.getElementById("mount")!;
  mount.innerHTML = renderToString(tree());
  assert.equal(mount.textContent, "loading", "never in the server's HTML: hidden amounts are only known in the browser");
  let root!: Root;
  const errors: unknown[] = [];
  await act(async () => { root = hydrateRoot(mount, tree(), { onRecoverableError: (error) => errors.push(error) }); });
  assert.deepEqual(errors, []);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    dom.window.close();
    Reflect.deleteProperty(globalThis, "t013Privy");
  });
  const answer = async (id: string | null) => {
    seen.length = 0;
    Object.assign(auth, { ready: true, authenticated: id !== null, user: id === null ? null : { id, linkedAccounts: [] } });
    await act(async () => root.render(tree()));
  };
  const cached = () => client.getQueryData(portfolioQuery(async () => null, undefined, true, OWN).queryKey);
  return { page, seen, reads, answer, cached };
}

const OWN_SUI = READY_PORTFOLIO.balances!.sui.atoms;

test("the page's balance shows while the sign-in service starts, then becomes the reader's own without another read", async (t) => {
  const { page, seen, reads, answer, cached } = await openPage(t, Promise.resolve(served()));
  assert.deepEqual([page.shown, page.live], [OWN_SUI, null], "shown, and never offered as the live balance");
  assert.equal(cached(), undefined, "nothing private is cached before the session is known");
  await answer(DID);
  await waitFor(() => page.live === OWN_SUI, "the reader's own balance");
  assert.deepEqual([...new Set(seen)], [OWN_SUI], "the figure never leaves the screen");
  assert.deepEqual(reads, []);
});

for (const [who, id] of [["someone else", "did:privy:other"], ["nobody", null]] as const) {
  test(`the page's balance goes away at once when the sign-in service names ${who}`, async (t) => {
    const { page, seen, answer, cached } = await openPage(t, Promise.resolve(served()));
    assert.equal(page.shown, OWN_SUI);
    await answer(id);
    if (id) await waitFor(() => page.live === "1", "the other person's own balance");
    assert.ok(!seen.includes(OWN_SUI), "not even for one render");
    assert.equal(cached(), undefined);
  });
}

test("a balance that arrives after the sign-in service named someone else is never shown", async (t) => {
  const late = Promise.withResolvers<ReturnType<typeof served>>();
  const { page, seen, answer, cached } = await openPage(t, late.promise);
  assert.equal(page.shown, null);
  await answer("did:privy:other");
  await act(async () => late.resolve(served()));
  assert.ok(!seen.includes(OWN_SUI));
  assert.equal(cached(), undefined);
});

test("signing out takes the page's balance away", async (t) => {
  const ended = Promise.withResolvers<void>();
  const { page } = await openPage(t, Promise.resolve(served()), () => ended.promise);
  assert.equal(page.shown, OWN_SUI);
  await act(async () => { void page.viewer!.signOut!(); });
  assert.equal(page.shown, null, "while the sign-out runs");
  await act(async () => ended.resolve());
  assert.equal(page.shown, null, "and once it is done, before the sign-in service has said so");
});
