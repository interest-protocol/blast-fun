import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { type TestContext } from "node:test";
import { JSDOM } from "jsdom";
import { act, useContext } from "react";
import { HeaderWalletPreview } from "../blast-ui/header-profile-preview.ts";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { QueryClient } from "@tanstack/react-query";
import { queryKeys } from "#web/lib/query/keys.ts";
import { QueryProvider, useAppQueryClient } from "#web/lib/query/provider.tsx";
import { waitFor } from "#web/test/fixtures/social/test-dom.ts";

const ACCOUNT_A = "00000000-0000-4000-8000-000000000001";
const ACCOUNT_B = "00000000-0000-4000-8000-000000000002";

// The external auth provider changes its principal before the real me query settles.
const privy = {
  ready: true,
  authenticated: true,
  user: { id: "principal-A" },
  getAccessToken: async () => privy.user.id,
  logout: async () => {},
};
Object.assign(globalThis, { t013Privy: privy });
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/privy-session.ts"))
      return {
        shortCircuit: true,
        url: "data:text/javascript,export const usePrivySession=()=>globalThis.t013Privy;",
      };
    return nextResolve(specifier, context);
  },
});
const { SocialSession } = await import("./SocialSession");
const { useSocialAccount } = await import("./use-social-account");
const { useSocialViewer } = await import("./SignInGate");
const { pageReader, whenReaderChanges } = await import("./page-reader.ts");

test("a blocked account preference returns a recoverable switch failure", async (t) => {
  const dom = new JSDOM("", { url: "https://blast.test" });
  const { rememberAccountSession } = await import("./account-selection");
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  try {
    t.mock.setter(document, "cookie", () => {
      throw new dom.window.DOMException("Cookie access denied.", "SecurityError");
    });
    assert.equal(rememberAccountSession("privy"), false);
  } finally {
    dom.window.close();
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  }
});

test("production SocialSession publishes a new principal during a held then refused me lookup and recovers the same owner", async () => {
  const dom = new JSDOM('<div id="mount"></div>', {
    url: "https://blast.test",
  });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const root = createRoot(document.getElementById("mount")!);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const original = globalThis.fetch;
  let answerB!: (response: Response) => void;
  let current!: ReturnType<typeof useSocialAccount>;
  let viewer!: ReturnType<typeof useSocialViewer>;
  const currentAccountId = () => current.account?.account_id;
  let failing = true;
  const reads: string[] = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("x-handle"))
      return Response.json({ updated: false });
    const token = new Headers(init?.headers).get("authorization")!;
    reads.push(token);
    if (token.endsWith("principal-B") && failing)
      return new Promise((resolve) => {
        answerB = resolve;
      });
    return Response.json({
      account: {
        account_id: token.endsWith("principal-A") ? ACCOUNT_A : ACCOUNT_B,
        kind: "new",
        callsign: "pilot",
        display_name: null,
        avatar_url: null,
        x_handle: null,
        verified: false,
        onboarding: { shown: false, completed: false },
        privacy: "public",
        sharing_since_ms: null,
        wallets: [],
      },
    });
  };
  function Probe() {
    current = useSocialAccount();
    viewer = useSocialViewer();
    const preview = useContext(HeaderWalletPreview);
    return (
      <span data-preview={preview?.address}>
        {current.status} {current.account?.account_id}
      </span>
    );
  }
  async function render() {
    await act(async () => {
      root.render(
        <QueryProvider client={client}>
          <SocialSession>
            <Probe />
          </SocialSession>
        </QueryProvider>,
      );
    });
  }
  try {
    await render();
    await waitFor(() => current.status !== "loading", "principal A's account lookup to settle");
    assert.equal(currentAccountId(), ACCOUNT_A);
    assert.equal(current.sessionIdentity, "principal-A");
    assert.equal(viewer.sessionIdentity, "principal-A");
    // What the page's shared reads are asked under, before the account itself has loaded too.
    const token = async () => (await pageReader(AbortSignal.timeout(1_000)))();
    let taken = 0;
    whenReaderChanges(() => { taken += 1; });
    assert.equal(await token(), "principal-A");
    const accountQuery = client.getQueryCache().find({ queryKey: queryKeys.me.account("principal-A"), exact: true });
    assert.equal(accountQuery?.getObserversCount(), 1, "only the session observes the account query");
    const unchanged = current;
    await render();
    assert.equal(current, unchanged, "rendering the same session preserves the shared account value");
    const { setAccountSwitchVerifying } = await import("./account-selection");
    await act(async () => setAccountSwitchVerifying(true, {
      address: "pending-address", sessionIdentity: "wallet", source: client, sourceSession: "principal-A",
      sourceAccount: ACCOUNT_A, target: new QueryClient(), user: "principal-A",
    }));
    assert.equal(document.querySelector("[data-preview]")?.getAttribute("data-preview"), "pending-address");
    client.setQueryData(["blast", "me", "private"], "A private");
    privy.user = { id: "principal-B" };
    await render();
    await waitFor(() => answerB !== undefined, "principal B's held lookup");
    assert.equal(document.querySelector("[data-preview]"), null);
    await act(async () => setAccountSwitchVerifying(false));
    assert.equal(current.sessionIdentity, "principal-B");
    assert.equal(current.status, "loading");
    assert.equal(viewer.sessionIdentity, "principal-B");
    assert.deepEqual([await token(), taken], ["principal-B", 1]);
    assert.equal(current.account, null);
    assert.equal(client.getQueryData(["blast", "me", "private"]), undefined);
    await act(async () => {
      answerB(
        Response.json(
          { error: { code: "service_unavailable" } },
          { status: 503 },
        ),
      );
    });
    await waitFor(() => current.status !== "loading", "principal B's refused lookup to settle");
    assert.equal(current.status, "error");
    assert.equal(current.account, null);
    failing = false;
    await act(async () => current.refresh());
    await waitFor(() => current.status === "ready", "principal B's recovered account");
    assert.equal(currentAccountId(), ACCOUNT_B);
    assert.equal(current.sessionIdentity, "principal-B");
    assert.equal(viewer.sessionIdentity, "principal-B");
    assert.ok(reads.some((token) => token.endsWith("principal-B")));
  } finally {
    await act(async () => root.unmount());
    client.clear();
    globalThis.fetch = original;
    dom.window.close();
    Reflect.deleteProperty(globalThis, "t013Privy");
  }
});

test("an expired secondary credential cannot take over the selected account", async () => {
  const dom = new JSDOM('<div id="mount"></div>', { url: "https://blast.test" });
  let getPrivyToken = true;
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
    t013Privy: {
      ...privy,
      user: { id: "principal-A" },
      getAccessToken: async () => getPrivyToken ? "principal-A" : null,
    },
  });
  const { rememberAccountSession } = await import("./account-selection");
  const { socialRequestAuth } = await import("./social-fetch.ts");
  const root = createRoot(document.getElementById("mount")!);
  const client = new QueryClient();
  const original = globalThis.fetch;
  let viewer!: ReturnType<typeof useSocialViewer>;
  let current!: ReturnType<typeof useSocialAccount>;
  let walletExpired = false;
  let revocations = 0;

  document.cookie = "__Host-blast_wallet_hint=1; Path=/; Secure";
  const reads: (string | null)[] = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("x-handle")) {
      return Response.json({ updated: false });
    }
    const token = new Headers(init?.headers).get("authorization");
    reads.push(token);
    if (init?.method === "DELETE") {
      assert.equal(token, null);
      assert.equal(String(url), "/api/social/sign-in/session");
      revocations++;
      document.cookie = "__Host-blast_wallet_hint=; Max-Age=0; Path=/; Secure";
      return Response.json({ signed_in: false });
    }
    if (!token && walletExpired) {
      document.cookie = "__Host-blast_wallet_hint=; Max-Age=0; Path=/; Secure";
      return Response.json({ error: { code: "unauthorized" } }, { status: 401 });
    }
    return Response.json({
      account: {
        account_id: token ? ACCOUNT_A : ACCOUNT_B,
        kind: "new",
        callsign: token ? "privy_pilot" : "slush_pilot",
        display_name: null,
        avatar_url: null,
        x_handle: null,
        verified: false,
        onboarding: { shown: true, completed: true },
        privacy: "public",
        sharing_since_ms: null,
        wallets: [],
      },
    });
  };

  function Probe() {
    viewer = useSocialViewer();
    current = useSocialAccount();
    return <span>{viewer.callsign}</span>;
  }

  try {
    assert.equal(rememberAccountSession("wallet"), true);
    const tree = <QueryProvider client={client}><SocialSession initialSelection="wallet"><Probe /></SocialSession></QueryProvider>;
    await act(async () => root.render(tree));
    await waitFor(() => viewer.callsign === "slush_pilot", "the selected Slush account");
    assert.equal(reads[0], null);
    assert.deepEqual((await socialRequestAuth(viewer.getAccessToken))?.headers, {});

    walletExpired = true;
    await act(async () => current.refresh());
    await waitFor(() => !viewer.signedIn, "the selected Slush session to expire");
    await act(async () => {});
    assert.equal(reads.at(-1), null, "Slush expiry does not select Privy");

    walletExpired = false;
    document.cookie = "__Host-blast_wallet_hint=1; Path=/; Secure";
    await act(async () => {
      assert.equal(rememberAccountSession("privy"), true);
      root.render(<QueryProvider client={client}><SocialSession initialSelection="privy" key="new-document"><Probe /></SocialSession></QueryProvider>);
    });
    await waitFor(() => viewer.callsign === "privy_pilot", "the selected Privy account");
    assert.deepEqual((await socialRequestAuth(viewer.getAccessToken))?.headers, { authorization: "Bearer principal-A" });
    await waitFor(() => !document.cookie.includes("__Host-blast_wallet_hint"), "foreign wallet cookie cleared");
    assert.equal(revocations, 1);
    assert.ok(!current.linkedSession);
    getPrivyToken = false;
    assert.equal(await socialRequestAuth(viewer.getAccessToken), null, "a missing Privy token cannot authenticate as Slush");
  } finally {
    await act(async () => root.unmount());
    client.clear();
    globalThis.fetch = original;
    dom.window.close();
    Reflect.deleteProperty(globalThis, "t013Privy");
  }
});

// Fails if one wallet's reader passes for another's: what the first was told of people would stand for the second.
test("each wallet's account is a reader of its own, and what a reader was told goes while nobody knows who reads", async (t) => {
  const dom = new JSDOM('<div id="mount"></div>', { url: "https://blast.test" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true, t013Privy: { ...privy, authenticated: false, user: null } });
  document.cookie = "__Host-blast_wallet_hint=1; Path=/; Secure";
  const { pageReader, setPageReader, whenReaderChanges } = await import("./page-reader.ts");
  const root = createRoot(document.getElementById("mount")!), client = new QueryClient();
  let accountId = ACCOUNT_A, held = Promise.withResolvers<void>(), current!: ReturnType<typeof useSocialAccount>, told = 0;
  t.mock.method(globalThis, "fetch", async () => {
    await held.promise;
    return Response.json({ account: { ...seededAccount, account_id: accountId } });
  });
  function Probe() { current = useSocialAccount(); return null; }
  const known = () => Promise.race([pageReader(AbortSignal.timeout(1_000)).then(() => true), new Promise(setImmediate).then(() => false)]);
  setPageReader(client, null);
  const stop = whenReaderChanges(() => { told += 1; });
  try {
    await act(async () => root.render(<QueryProvider client={client}><SocialSession initialSelection="wallet"><Probe /></SocialSession></QueryProvider>));
    assert.equal(current.sessionIdentity, "wallet");
    assert.deepEqual([told, await known()], [1, false], "what the visitor was told goes before the account is known, and reads wait for it");
    await act(async () => held.resolve());
    await waitFor(() => current.status === "ready", "the first wallet's account");
    assert.deepEqual([told, await known()], [1, true]);
    accountId = ACCOUNT_B;
    await act(async () => current.refresh());
    await waitFor(() => current.account?.account_id === ACCOUNT_B, "the second wallet's account");
    assert.deepEqual([current.sessionIdentity, told], ["wallet", 2]);
    await act(async () => current.refresh());
    assert.equal(told, 2, "the same account again is the same reader");
  } finally {
    stop();
    held = Promise.withResolvers();
    await act(async () => root.unmount());
    client.clear();
    dom.window.close();
    Reflect.deleteProperty(globalThis, "t013Privy");
  }
});

test("only the verified principal's first pending account can warm the portfolio", async (t) => {
  const { useWalletSession } = await import("./WalletSession");
  const dom = new JSDOM('<div id="mount"></div>', { url: "https://blast.test" });
  const auth = { ...privy, user: { id: "principal-A", linkedAccounts: [] } };
  Object.assign(globalThis, {
    window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true, t013Privy: auth,
  });
  const root = createRoot(document.getElementById("mount")!);
  const client = new QueryClient();
  const response = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", () => response.promise);
  let current!: ReturnType<typeof useSocialAccount>;
  let wallet!: ReturnType<typeof useWalletSession>;
  let active!: QueryClient;
  function Probe() {
    active = useAppQueryClient();
    current = useSocialAccount();
    wallet = useWalletSession();
    return null;
  }
  const render = () => act(async () => root.render(
    <QueryProvider client={client}><SocialSession><Probe /></SocialSession></QueryProvider>,
  ));
  const candidate = { address: `0x${"a".repeat(64)}`, sessionIdentity: "principal-A" };
  try {
    const { HOME_FEED_ENDPOINT } = await import("./feed-client");
    const feed = queryKeys.feed.list(HOME_FEED_ENDPOINT);
    client.setQueryData(feed, { pages: [], pageParams: [] }, { updatedAt: 123 });
    client.setQueryData(queryKeys.me.portfolioRead(), "old viewer");
    await render();
    assert.equal(current.pendingPortfolioWallet, undefined);
    const prepared = new QueryClient();
    await act(async () => wallet.activateVerified!("privy", { ...candidate, client: prepared }));
    assert.equal(active, prepared);
    assert.equal(active.getQueryState(feed)?.dataUpdatedAt, 123);
    assert.equal(active.getQueryData(queryKeys.me.portfolioRead()), undefined);
    assert.equal(client.getQueryCache().getAll().length, 0);
    assert.equal(current.status, "loading");
    assert.equal(current.pendingPortfolioWallet, candidate.address);
    auth.user.id = "principal-B";
    await render();
    assert.equal(current.sessionIdentity, "principal-B");
    assert.equal(current.pendingPortfolioWallet, undefined);
    auth.user.id = "principal-A";
    await render();
    assert.equal(current.pendingPortfolioWallet, undefined, "a discarded hint never returns");
    await act(async () => wallet.activateVerified!("privy", candidate));
    assert.equal(current.pendingPortfolioWallet, candidate.address);
    await act(async () => response.resolve(Response.json({}, { status: 503 })));
    await waitFor(() => current.status === "error", "account refusal");
    assert.equal(current.pendingPortfolioWallet, undefined);
    assert.equal(current.account, null);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    dom.window.close();
    Reflect.deleteProperty(globalThis, "t013Privy");
  }
});

const privySeedDid = "did:privy:seed-a";
const seededAccount = {
  account_id: ACCOUNT_A,
  kind: "new",
  callsign: "pilot",
  display_name: "From the page",
  avatar_url: null,
  x_handle: null,
  verified: false,
  onboarding: { shown: true, completed: true },
  privacy: "private",
  sharing_since_ms: null,
  wallets: [],
} as const;

for (const scenario of ["match", "mismatch", "expired", "in flight", "cached", "invalidated", "wallet"] as const) {
  test(`the page's verified account and first settled browser session: ${scenario}`, async (t) => {
    const dom = new JSDOM('<div id="mount"></div>', { url: "https://blast.test" });
    const firstDid = scenario === "mismatch" ? "did:privy:seed-b" : privySeedDid;
    const auth = {
      ...privy,
      ready: false,
      authenticated: false,
      user: null as { id: string; linkedAccounts: [] } | null,
      getAccessToken: async (): Promise<string | null> => auth.user?.id ?? null,
    };
    Object.assign(globalThis, {
      window: dom.window,
      document: dom.window.document,
      IS_REACT_ACT_ENVIRONMENT: true,
      t013Privy: auth,
    });

    const seed = {
      did: privySeedDid,
      expiresAtMs: Date.now() + (scenario === "expired" ? -1 : 60_000),
      account: seededAccount,
    };
    const mount = document.getElementById("mount")!;
    let root: Root | undefined;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const reads: string[] = [];
    const networkAccount = {
      ...seededAccount,
      account_id: scenario === "mismatch" ? ACCOUNT_B : ACCOUNT_A,
      display_name: "From the network",
    };
    const cachedAccount = { ...networkAccount, display_name: "From an existing query" };
    const accountKey = queryKeys.me.account(privySeedDid);
    const inFlight = Promise.withResolvers<{ status: "ready"; account: typeof networkAccount }>();
    t.mock.method(globalThis, "fetch", async (url: URL | string, init?: RequestInit) => {
      assert.equal(new URL(String(url), dom.window.location.origin).pathname, "/api/social/me");
      reads.push(new Headers(init?.headers).get("authorization") ?? "");
      return Response.json({ account: networkAccount });
    });

    let account!: ReturnType<typeof useSocialAccount>;
    const room: (number | undefined)[] = [];
    function Probe() {
      account = useSocialAccount();
      if (account.status === "loading" && account.sessionIdentity) room.push(account.walletCount);
      return null;
    }

    const tree = () => <QueryProvider client={client}>
      <SocialSession initialSelection={scenario === "wallet" ? "wallet" : null} accountSeed={seed} walletCount={2}><Probe /></SocialSession>
    </QueryProvider>;
    const render = () => act(async () => root!.render(tree()));

    try {
      if (scenario === "in flight") {
        void client.fetchQuery({ queryKey: accountKey, queryFn: () => inFlight.promise });
      }
      if (scenario === "cached" || scenario === "invalidated") {
        client.setQueryData(accountKey, { status: "ready", account: cachedAccount });
      }
      if (scenario === "invalidated") {
        await client.invalidateQueries({ queryKey: accountKey, exact: true, refetchType: "none" });
      }
      if (scenario === "wallet") {
        const { rememberAccountSession } = await import("./account-selection");
        assert.equal(rememberAccountSession("wallet"), true);
        document.cookie = "__Host-blast_wallet_hint=1; Path=/; Secure";
        auth.ready = true;
        auth.authenticated = true;
        auth.user = { id: privySeedDid, linkedAccounts: [] };
      }
      mount.innerHTML = renderToString(tree());
      const hydrationErrors: unknown[] = [];
      await act(async () => {
        root = hydrateRoot(mount, tree(), { onRecoverableError: (error) => hydrationErrors.push(error) });
      });
      assert.deepEqual(hydrationErrors, []);
      if (scenario === "wallet") {
        await waitFor(() => account.status === "ready", "the selected wallet account");
        assert.deepEqual(account.account, networkAccount);
        assert.deepEqual(reads, ["", `Bearer ${privySeedDid}`]);
        assert.equal(client.getQueryData(queryKeys.me.account(privySeedDid)), undefined);
        return;
      }
      assert.equal(account.status, "loading");
      assert.equal(account.account, null);
      // Until the session is confirmed the page's answer gives a number to hold room for, and nothing else.
      assert.equal(account.walletCount, 2);
      assert.deepEqual(reads, []);

      const previousPrivateKey = ["blast", "me", "private-fixture"];
      client.setQueryData(previousPrivateKey, "other private data");
      auth.ready = true;
      auth.authenticated = true;
      auth.user = { id: firstDid, linkedAccounts: [] };
      await render();
      if (scenario === "in flight") {
        assert.equal(account.status, "loading");
        await act(async () => inFlight.resolve({ status: "ready", account: networkAccount }));
      }
      const expectedAccount = scenario === "match" ? seededAccount : scenario === "cached" ? cachedAccount : networkAccount;
      await waitFor(() => account.account?.display_name === expectedAccount.display_name, "the selected account");
      assert.equal(account.status, "ready");
      assert.deepEqual(account.account, expectedAccount);
      assert.equal(client.getQueryData(previousPrivateKey), undefined);
      const reusesQuery = scenario === "match" || scenario === "cached" || scenario === "in flight";
      assert.deepEqual(reads, reusesQuery ? [] : [`Bearer ${firstDid}`]);

      if (scenario === "match") {
        await render();
        assert.deepEqual(client.getQueryData(queryKeys.me.account(privySeedDid)), { status: "ready", account: seededAccount });
        assert.deepEqual(reads, []);
        await act(async () => account.refresh());
        await waitFor(() => account.account?.display_name === networkAccount.display_name, "refreshed account");
        assert.deepEqual(reads, [`Bearer ${privySeedDid}`]);
        auth.authenticated = false;
        await render();
        assert.equal(account.status, "signed_out");
        auth.authenticated = true;
        await render();
        await waitFor(() => reads.length === 2 && account.status === "ready", "new account read after signing in again");
        assert.deepEqual(account.account, networkAccount);

        await act(async () => root!.render(<QueryProvider client={client}>{null}</QueryProvider>));
        client.removeQueries({ queryKey: queryKeys.me.account(privySeedDid), exact: true });
        await render();
        await waitFor(() => reads.length === 3 && account.status === "ready", "a fresh account read on history remount");
        assert.deepEqual(account.account, networkAccount);
      }

      if (scenario === "mismatch") {
        assert.deepEqual([...new Set(room)], [undefined], "another person's count holds no room");
        auth.user = { id: privySeedDid, linkedAccounts: [] };
        await render();
        await waitFor(() => reads.length === 2 && account.status === "ready", "new account read after switching to the original account");
        assert.equal(reads[1], `Bearer ${privySeedDid}`);
        assert.deepEqual(account.account, networkAccount);
      }
    } finally {
      inFlight.resolve({ status: "ready", account: networkAccount });
      await act(async () => root?.unmount());
      client.clear();
      dom.window.close();
      Reflect.deleteProperty(globalThis, "t013Privy");
    }
  });
}

const linkedXAccount = { type: "twitter_oauth", subject: "x-pilot", username: "Pilot" } as const;

test("a signed-out visitor with no Privy user skips account and handle reads", async (t) => {
  await withHandleSync(t, { signedOut: true, handle: null, verified: false }, async ({ posts, currentAccount }) => {
    assert.equal(currentAccount(), null);
    assert.deepEqual(posts, []);
  });
});

test("an SDK user without an X link skips handle sync", async (t) => {
  const google = { type: "google_oauth", subject: "google-pilot", email: "pilot@example.test" } as const;
  await withHandleSync(t, { linkedAccounts: [google], handle: null, verified: false }, async ({ posts }) => {
    assert.deepEqual(posts, []);
  });
});

test("a verified account with the exact linked handle skips handle sync", async (t) => {
  await withHandleSync(t, { linkedAccounts: [linkedXAccount], handle: "Pilot", verified: true }, async ({ posts }) => {
    assert.deepEqual(posts, []);
  });
});

test("an exact handle without a stored subject still posts for repair", async (t) => {
  await withHandleSync(t, { linkedAccounts: [linkedXAccount], handle: "Pilot", verified: false }, async ({ posts }) => {
    await waitFor(() => posts.length === 1, "the missing-subject repair", 1_000);
    assert.deepEqual(posts, ["Bearer principal-A"]);
  });
});

test("a case-only X rename posts once and refreshes account and profile data", async (t) => {
  await withHandleSync(t, {
    linkedAccounts: [linkedXAccount],
    handle: "pilot",
    verified: true,
    repair: { handle: "Pilot", verified: true },
  }, async ({ posts, client, currentAccount }) => {
    await waitFor(() => currentAccount()?.x_handle === "Pilot", "the updated account handle", 1_000);
    assert.deepEqual(posts, ["Bearer principal-A"]);
    assert.equal(client.getQueryState(queryKeys.profiles.all)?.isInvalidated, true);
  });
});

test("a failed account lookup leaves the linked handle refresh to the server", async (t) => {
  await withHandleSync(t, { linkedAccounts: [linkedXAccount], handle: null, verified: false, accountUnavailable: true }, async ({ posts }) => {
    await waitFor(() => posts.length === 1, "handle refresh after the failed lookup", 1_000);
    assert.deepEqual(posts, ["Bearer principal-A"]);
  });
});

test("an unavailable linked-account list leaves handle refresh to the server", async (t) => {
  await withHandleSync(t, { handle: "Pilot", verified: true }, async ({ posts }) => {
    await waitFor(() => posts.length === 1, "handle refresh without the Privy link snapshot", 1_000);
    assert.deepEqual(posts, ["Bearer principal-A"]);
  });
});

test("a linked X account without a username can still need repair", async (t) => {
  const linkWithoutHandle = { ...linkedXAccount, username: null };
  await withHandleSync(t, { linkedAccounts: [linkWithoutHandle], handle: null, verified: true }, async ({ posts }) => {
    await waitFor(() => posts.length === 1, "handle refresh without a linked username", 1_000);
    assert.deepEqual(posts, ["Bearer principal-A"]);
  });
});

test("a missing subject is repaired once even when Privy has no username", async (t) => {
  await withHandleSync(t, {
    linkedAccounts: [{ ...linkedXAccount, username: null }],
    handle: "Pilot",
    verified: false,
    repair: { handle: "Pilot", verified: true },
  }, async ({ posts, currentAccount }) => {
    await waitFor(() => currentAccount()?.verified, "the repaired account subject", 1_000);
    await act(async () => {});
    assert.deepEqual(posts, ["Bearer principal-A"]);
  });
});

async function withHandleSync(
  t: TestContext,
  scenario: Readonly<{
    linkedAccounts?: readonly (
      | Readonly<{ type: "twitter_oauth"; subject: string; username: string | null }>
      | Readonly<{ type: "google_oauth"; subject: string; email: string }>
    )[];
    signedOut?: true;
    handle: string | null;
    verified: boolean;
    repair?: Readonly<{ handle: string; verified: boolean }>;
    accountUnavailable?: boolean;
  }>,
  verify: (result: Readonly<{
    posts: (string | null)[];
    client: QueryClient;
    currentAccount: () => ReturnType<typeof useSocialAccount>["account"] | undefined;
  }>) => Promise<void>,
) {
  const dom = new JSDOM('<div id="mount"></div>', { url: "https://blast.test" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
    t013Privy: {
      ...privy,
      authenticated: !scenario.signedOut,
      user: scenario.signedOut ? null : { id: "principal-A", linkedAccounts: scenario.linkedAccounts },
      getAccessToken: async () => "principal-A",
    },
  });
  const root = createRoot(document.getElementById("mount")!);
  const client = new QueryClient();
  client.setQueryData(queryKeys.profiles.all, "previous profile");
  const posts: (string | null)[] = [];
  let { handle, verified } = scenario;
  let accountState: ReturnType<typeof useSocialAccount> | undefined;
  let accountLookupStarted = false;
  const accountCanSettle = Promise.withResolvers<void>();
  t.mock.method(globalThis, "fetch", async (url: URL | string, init?: RequestInit) => {
    const path = new URL(String(url), dom.window.location.origin).pathname;
    if (path === "/api/social/me/x-handle") {
      assert.equal(init?.method, "POST");
      posts.push(new Headers(init?.headers).get("authorization"));
      const repair = posts.length === 1 ? scenario.repair : undefined;
      if (repair) {
        ({ handle, verified } = repair);
      }
      return Response.json({ updated: repair !== undefined });
    }
    assert.equal(path, "/api/social/me");
    assert.equal(init?.method ?? "GET", "GET");
    accountLookupStarted = true;
    await accountCanSettle.promise;
    if (scenario.accountUnavailable) {
      return Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
    }
    return Response.json({
      account: {
        account_id: ACCOUNT_A,
        kind: "new",
        callsign: "pilot",
        display_name: null,
        avatar_url: null,
        x_handle: handle,
        verified,
        onboarding: { shown: false, completed: false },
        privacy: "public",
        sharing_since_ms: null,
        wallets: [],
      },
    });
  });
  function Probe() {
    accountState = useSocialAccount();
    return null;
  }

  try {
    await act(async () => {
      root.render(<QueryProvider client={client}><SocialSession><Probe /></SocialSession></QueryProvider>);
    });
    if (scenario.signedOut) {
      await waitFor(() => accountState?.status === "signed_out", "the signed-out session");
      assert.equal(accountLookupStarted, false);
    } else {
      await waitFor(() => accountLookupStarted, "the account lookup to start");
      assert.deepEqual(posts, [], "handle sync waits for the first account result");
      await act(async () => accountCanSettle.resolve());
      await waitFor(() => accountState?.status === (scenario.accountUnavailable ? "error" : "ready"), "the account lookup to settle");
    }
    await act(async () => {});
    await verify({ posts, client, currentAccount: () => accountState?.account });
  } finally {
    await act(async () => root.unmount());
    accountCanSettle.resolve();
    client.clear();
    dom.window.close();
    Reflect.deleteProperty(globalThis, "t013Privy");
  }
}

for (const [status, description] of [
  [503, "a failed ownership lookup and repeated sign-out failures cannot resume X"],
  [401, "a rejected inactive X session is logged out and cannot be refreshed into view"],
  [200, "a selected Slush session signs out a foreign X account and never resumes it"],
] as const) test(description, async () => {
  const unavailable = status === 503;
  // X is signed in to account A; Slush runs account B in this tab. An unlink of B's Slush ended B's wallet session.
  const dom = new JSDOM('<div id="mount"></div>', { url: "https://blast.test" });
  let logouts = 0;
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
    t013Privy: { ...privy, user: { id: "principal-A" }, logout: async () => { logouts += 1; if (unavailable) throw new Error("logout unavailable"); } },
  });
  const { rememberAccountSession, selectedAccountSession } = await import("./account-selection");
  const root = createRoot(document.getElementById("mount")!);
  const client = new QueryClient();
  const original = globalThis.fetch;
  const methods: string[] = [];
  let viewer!: ReturnType<typeof useSocialViewer>;
  document.cookie = "__Host-blast_wallet_hint=1; Path=/; Secure";
  globalThis.fetch = async (url, init) => {
    methods.push(`${init?.method ?? "GET"} ${String(url)}`);
    if (String(url).endsWith("x-handle")) return Response.json({ updated: false });
    const token = new Headers(init?.headers).get("authorization");
    if (token && status !== 200) return new Response(null, { status });
    if (init?.method === "DELETE") {
      document.cookie = "__Host-blast_wallet_hint=; Max-Age=0; Path=/; Secure";
      return Response.json({ signed_in: false });
    }
    return Response.json({
      account: {
        account_id: token ? ACCOUNT_A : ACCOUNT_B,
        kind: "new",
        callsign: token ? "privy_pilot" : "slush_pilot",
        display_name: null,
        avatar_url: null,
        x_handle: null,
        verified: false,
        onboarding: { shown: true, completed: true },
        privacy: "public",
        sharing_since_ms: null,
        wallets: [],
      },
    });
  };
  function Probe() {
    viewer = useSocialViewer();
    return null;
  }
  try {
    assert.equal(rememberAccountSession("wallet"), true);
    await act(async () => root.render(<QueryProvider client={client}><SocialSession initialSelection="wallet"><Probe /></SocialSession></QueryProvider>));
    await waitFor(() => viewer.callsign === "slush_pilot", "the Slush account");
    if (unavailable) {
      await waitFor(() => methods.filter(method => method === "GET /api/social/me").length >= 2, "ownership lookup");
      await act(async () => { await viewer.leaveWallet!(); });
      assert.equal(selectedAccountSession(document.cookie), "wallet");
      for (let attempt = 0; attempt < 2; attempt++) {
        await act(async () => { await assert.rejects(viewer.signOut!(), /logout unavailable/); });
        assert.equal(selectedAccountSession(document.cookie), "wallet");
        assert.equal(viewer.signedIn, false);
      }
      return;
    }
    await waitFor(() => logouts === 1, "foreign X logout");
    methods.length = 0;
    // jsdom does not navigate on reload; the choice it leaves behind is what the reloaded tab opens.
    await act(async () => { await viewer.leaveWallet!(); });
    assert.equal(selectedAccountSession(document.cookie), "wallet", "the ended wallet stays selected so the tab cannot resume the other account");
    assert.equal(logouts, 1);
    assert.deepEqual(methods.filter((call) => call.startsWith("DELETE")), [], "no wallet sign-out that could end another tab's wallet");
  } finally {
    await act(async () => root.unmount());
    client.clear();
    globalThis.fetch = original;
    dom.window.close();
    Reflect.deleteProperty(globalThis, "t013Privy");
  }
});

test("a same-account session stays hidden through a failed lookup, recovers, and signs out both providers even on partial failure", async () => {
  const dom = new JSDOM('<div id="mount"></div>', { url: "https://blast.test" });
  let logouts = 0;
  Object.assign(globalThis, {
    window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true,
    t013Privy: { ...privy, user: { id: "principal-A" }, logout: async () => { logouts += 1; } },
  });
  document.cookie = "__Host-blast_wallet_hint=1; Path=/; Secure";
  const root = createRoot(document.getElementById("mount")!);
  const client = new QueryClient();
  const original = globalThis.fetch;
  let checks = 0;
  let deletes = 0;
  let current!: ReturnType<typeof useSocialAccount>;
  let viewer!: ReturnType<typeof useSocialViewer>;
  function Probe() {
    current = useSocialAccount();
    viewer = useSocialViewer();
    return null;
  }
  globalThis.fetch = async (url, init) => {
    if (init?.method === "DELETE") {
      deletes++;
      return new Response(null, { status: 503 });
    }
    if (String(url).endsWith("x-handle")) return Response.json({ updated: false });
    if (!new Headers(init?.headers).has("authorization") && ++checks === 1) return new Response(null, { status: 503 });
    return Response.json({ account: {
      account_id: ACCOUNT_A, kind: "new", callsign: "same_pilot", display_name: null, avatar_url: null,
      x_handle: null, verified: false, onboarding: { shown: true, completed: true },
      privacy: "public", sharing_since_ms: null, wallets: [],
    } });
  };
  try {
    await act(async () => root.render(<QueryProvider client={client}><SocialSession><Probe /></SocialSession></QueryProvider>));
    await waitFor(() => checks === 1, "the failed ownership check");
    assert.ok(!current.linkedSession);
    await waitFor(() => current.linkedSession, "the recovered same-owner pair");
    assert.equal(checks, 2);
    assert.equal(logouts, 0);
    await act(async () => { await assert.rejects(viewer.signOut!(), /wallet session did not end/); });
    assert.equal(deletes, 1);
    assert.equal(logouts, 1);
    assert.ok(document.cookie.includes("blast_active_account=privy"), "the failed wallet logout cannot activate the wallet");
  } finally {
    await act(async () => root.unmount());
    client.clear();
    globalThis.fetch = original;
    dom.window.close();
    Reflect.deleteProperty(globalThis, "t013Privy");
  }
});
