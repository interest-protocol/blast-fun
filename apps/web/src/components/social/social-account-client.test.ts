import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { queryKeys } from "#web/lib/query/keys.ts";
import { fixtureWallet } from "../../../test/fixtures/social/trade/trade-fixtures.ts";
import { walletIdentityScope } from "./queries.ts";
import { clearViewerQueries } from "#web/lib/query/invalidate.ts";
import { previewWallet, rememberWallet } from "./wallet-switch-preview.ts";
import { createWalletWarmup, warmWalletSummary, stageWalletReads, switchTokenSource, SwitchWalletChanged } from "./wallet-switch-reads.ts";

import {
  fetchSocialAccount,
  refreshSocialXHandle,
  SOCIAL_ACCOUNT_LOADING,
  SOCIAL_ACCOUNT_SIGNED_OUT,
  SOCIAL_ME_URL,
  socialAccountFromSession,
} from "./social-account-client.ts";

/** Social-feed T-002: the client side of `me` that `useSocialAccount` exposes as `{ status, account }`. */

const ACCOUNT = {
  account_id: "00000000-0000-4000-8000-000000000001",
  kind: "member",
  callsign: "pilot_one",
  display_name: "Pilot One",
  avatar_url: null,
  x_handle: "pilot_one",
  verified: true,
  onboarding: { shown: false, completed: false },
  privacy: "public",
  sharing_since_ms: null,
  wallets: [],
};

test("X handle refresh uses the Privy bearer token and reports only successful updates", async () => {
  const refreshed = fetchReturning(200, { updated: true });
  assert.equal(await refreshSocialXHandle({ getAccessToken: async () => "token", fetch: refreshed.fetch }), true);
  assert.equal(refreshed.calls[0]?.url, `${SOCIAL_ME_URL}/x-handle`);
  assert.equal(refreshed.calls[0]?.init?.method, "POST");
  assert.equal(new Headers(refreshed.calls[0]?.init?.headers).get("authorization"), "Bearer token");
  for (const [status, body] of [[200, { updated: false }], [503, { updated: true }], [200, null], [200, { updated: "true" }]] as const) {
    const response = fetchReturning(status, body);
    assert.equal(await refreshSocialXHandle({ getAccessToken: async () => "token", fetch: response.fetch }), false);
  }
});

test("X handle refresh skips wallet-only sessions and tolerates token, network and abort failures", async () => {
  const response = fetchReturning(200, { updated: true });
  for (const getAccessToken of [async () => null, async () => { throw new Error("Privy unavailable"); }]) {
    assert.equal(await refreshSocialXHandle({ getAccessToken, fetch: response.fetch }), false);
  }
  const controller = new AbortController();
  controller.abort();
  assert.equal(await refreshSocialXHandle({ getAccessToken: async () => "token", fetch: response.fetch, signal: controller.signal }), false);
  assert.equal(response.calls.length, 0);
  assert.equal(await refreshSocialXHandle({ getAccessToken: async () => "token", fetch: async () => { throw new Error("offline"); } }), false);
});

function fetchReturning(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return Response.json(body, { status });
  }) as unknown as typeof globalThis.fetch;
  return { calls, fetch };
}

test("a successful account response must satisfy the complete public contract", async () => {
  for (const account of [
    { ...ACCOUNT, verified: undefined },
    { ...ACCOUNT, account_id: "invalid" },
    { ...ACCOUNT, wallets: [{ address: "0x1", kind: "slush", linked_at_ms: 0 }] },
  ]) {
    const response = fetchReturning(200, { account });
    const result = await fetchSocialAccount({ getAccessToken: async () => "token", fetch: response.fetch });
    assert.equal(result.status, "error");
    assert.equal(response.calls.length, 1, "malformed accounts never trigger provisioning");
  }
});

test("the session decides before any read: Privy starting is loading, signed out is signed_out", () => {
  assert.deepEqual(socialAccountFromSession({ ready: false, authenticated: false }), SOCIAL_ACCOUNT_LOADING);
  assert.deepEqual(socialAccountFromSession({ ready: true, authenticated: false }), SOCIAL_ACCOUNT_SIGNED_OUT);
  assert.equal(socialAccountFromSession({ ready: true, authenticated: true }), null);
});

test("me with the Privy token: an existing account, a refused token, a failure", async () => {
  const ok = fetchReturning(200, { account: ACCOUNT });
  assert.deepEqual(await fetchSocialAccount({ getAccessToken: async () => "tok-1", fetch: ok.fetch }), { status: "ready", account: ACCOUNT });
  assert.equal(ok.calls[0]?.url, SOCIAL_ME_URL);
  assert.equal(new Headers(ok.calls[0]?.init?.headers).get("authorization"), "Bearer tok-1");
  assert.equal(new Headers(ok.calls[0]?.init?.headers).get("x-blast-me-sign-in-field"), "1", "asks for the sign-in field it can parse");
  assert.equal(ok.calls[0]?.init?.cache, "no-store");

  assert.equal(ok.calls.length, 1, "existing Mission Control accounts are never provisioned again");

  const refused = fetchReturning(401, { error: { code: "unauthorized", message: "Sign in to continue." } });
  assert.deepEqual(await fetchSocialAccount({ getAccessToken: async () => "tok-1", fetch: refused.fetch }), SOCIAL_ACCOUNT_SIGNED_OUT);

  // OA-16: no Privy token reads `me` with the wallet session cookie (no Authorization header).
  const noToken = fetchReturning(200, { account: ACCOUNT });
  assert.deepEqual(await fetchSocialAccount({ getAccessToken: async () => null, fetch: noToken.fetch }), { status: "ready", account: ACCOUNT });
  assert.equal(new Headers(noToken.calls[0]?.init?.headers).get("authorization"), null);
  assert.equal(noToken.calls[0]?.init?.credentials, "same-origin");
  const noSession = fetchReturning(401, { error: { code: "unauthorized", message: "Sign in to continue." } });
  assert.deepEqual(await fetchSocialAccount({ getAccessToken: async () => null, fetch: noSession.fetch }), SOCIAL_ACCOUNT_SIGNED_OUT);

  for (const [status, body] of [[503, { error: { code: "service_unavailable" } }], [429, {}], [200, { nope: true }], [200, { account: { callsign: 1 } }]] as const) {
    const failed = fetchReturning(status, body);
    assertAccountError(await fetchSocialAccount({ getAccessToken: async () => "tok-1", fetch: failed.fetch }));
  }
  const offline = (async () => {
    throw new TypeError("network");
  }) as unknown as typeof globalThis.fetch;
  assertAccountError(await fetchSocialAccount({ getAccessToken: async () => "tok-1", fetch: offline }));
  assertAccountError(await fetchSocialAccount({ getAccessToken: async () => { throw new Error("privy"); }, fetch: ok.fetch }));
});

test("new Privy and wallet sessions get saved random identities before becoming ready, with no identity form", async () => {
  const generated = { ...ACCOUNT, kind: "new", callsign: "cosmic_otter_1234", display_name: "Cosmic Otter" };
  for (const token of ["tok-1", null]) {
    const calls: string[] = [];
    let finish!: (response: Response) => void;
    const created = new Promise<Response>((resolve) => { finish = resolve; });
    let ready = false;
    const result = fetchSocialAccount({ getAccessToken: async () => token, fetch: async (url, init) => {
      calls.push(String(url));
      if (init?.method !== "POST") return Response.json({ account: null });
      assert.equal(String(url), "/api/social/accounts");
      assert.deepEqual(JSON.parse(String(init.body)), {});
      assert.equal(new Headers(init.headers).get("authorization"), token ? `Bearer ${token}` : null);
      assert.equal(init.credentials, "same-origin");
      return created;
    } }).then((state) => { ready = true; return state; });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(ready, false, "the account stays loading until its identity is saved");
    assert.deepEqual(calls, [SOCIAL_ME_URL, "/api/social/accounts"]);
    finish(Response.json({ account: generated }, { status: 201 }));
    assert.deepEqual(await result, { status: "ready", account: generated });
  }
});

test("an account created by another tab is read once more; an unresolved conflict cannot loop", async () => {
  for (const account of [ACCOUNT, null]) {
    let reads = 0;
    let creates = 0;
    const result = await fetchSocialAccount({ getAccessToken: async () => "tok-1", fetch: async (_url, init) => {
      if (init?.method === "POST") {
        creates++;
        return Response.json({ error: { code: "account_exists" } }, { status: 409 });
      }
      return Response.json({ account: ++reads === 1 ? null : account });
    } });
    if (account) assert.deepEqual(result, { status: "ready", account });
    else assertAccountError(result);
    assert.equal(reads, 2);
    assert.equal(creates, 1);
  }
});

test("failed account creation offers account retry; an expired session is signed out", async () => {
  for (const status of [401, 429, 503, 201]) {
    const result = await fetchSocialAccount({ getAccessToken: async () => "tok-1", fetch: async (_url, init) => init?.method === "POST"
      ? Response.json({ error: { code: status === 401 ? "unauthorized" : "service_unavailable" } }, { status })
      : Response.json({ account: null }) });
    if (status === 401) assert.deepEqual(result, SOCIAL_ACCOUNT_SIGNED_OUT);
    else assertAccountError(result);
  }
  assertAccountError(await fetchSocialAccount({ getAccessToken: async () => "tok-1", fetch: async (_url, init) => {
    if (init?.method === "POST") throw new Error("offline");
    return Response.json({ account: null });
  } }));
  assertAccountError(await fetchSocialAccount({ getAccessToken: async () => "tok-1", fetch: async (_url, init) => init?.method === "POST"
    ? Response.json({ account: { account_id: ACCOUNT.account_id, callsign: ACCOUNT.callsign } }, { status: 201 })
    : Response.json({ account: null }) }));
});

test("an aborted account creation rethrows so a cancelled session load drops it", async () => {
  const controller = new AbortController();
  await assert.rejects(fetchSocialAccount({ getAccessToken: async () => "tok-1", signal: controller.signal, fetch: async (_url, init) => {
    if (init?.method !== "POST") return Response.json({ account: null });
    assert.equal(init.signal, controller.signal);
    controller.abort();
    throw new DOMException("aborted", "AbortError");
  } }), { name: "AbortError" });
});

test("an aborted read rethrows so the hook drops it", async () => {
  const controller = new AbortController();
  const fetch = (async () => {
    controller.abort();
    throw new DOMException("aborted", "AbortError");
  }) as unknown as typeof globalThis.fetch;
  await assert.rejects(fetchSocialAccount({ getAccessToken: async () => "tok-1", fetch, signal: controller.signal }), { name: "AbortError" });
});

test("OA-16: before reading me, Privy starting is loading; neither a Privy session nor a wallet hint is signed out", () => {
  assert.deepEqual(socialAccountFromSession({ ready: false, authenticated: false, wallet: true }), SOCIAL_ACCOUNT_LOADING);
  assert.deepEqual(socialAccountFromSession({ ready: true, authenticated: false }), SOCIAL_ACCOUNT_SIGNED_OUT);
  assert.equal(socialAccountFromSession({ ready: true, authenticated: false, wallet: true }), null);
  assert.equal(socialAccountFromSession({ ready: true, authenticated: true }), null);
});

function assertAccountError(state: Awaited<ReturnType<typeof fetchSocialAccount>>) {
  assert.equal(state.status, "error");
  assert.equal(state.account, null);
  assert.match(state.message ?? "", /Code: [a-z0-9_-]+\./);
  assert.doesNotMatch(state.message ?? "", /privy|offline|network$/i);
}

test("switch reads share only the pending token lookup, not a later retry", async () => {
  let calls = 0;
  const token = switchTokenSource(async () => String(++calls));
  assert.deepEqual(await Promise.all([token(), token(), token()]), ["1", "1", "1"]);
  assert.equal(await token(), "2");
});

const verifiedAt = Date.now();
const verifiedIdentity = (address: string, signer: "privy" | "wallet" = "privy") => ({
  wallet: { ...fixtureWallet("sponsored"), signer, address, coins: null }, verifiedAt,
});

test("switching can overlap the summary without changing the current viewer or waiting for the balance", async (t) => {
  const current = new QueryClient();
  const client = new QueryClient();
  const address = `0x${"a".repeat(64)}`;
  const wallet = { address, kind: "embedded", linked_at_ms: 0 };
  const account = { ...ACCOUNT, wallets: [wallet] };
  const candidate = { address, sessionIdentity: "target", client };
  const queryKey = [...queryKeys.me.portfolioRead(), "wallet", "prior"];
  const observer = new QueryObserver(current, { queryKey, initialData: "prior", staleTime: Infinity });
  const unsubscribe = observer.subscribe(() => {});
  t.after(() => { unsubscribe(); current.clear(); client.clear(); });
  const calls: string[] = [];
  let summarySignal: AbortSignal | undefined;
  const response = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input, "https://blast.test");
    calls.push(url.pathname);
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer target");
    if (url.pathname === SOCIAL_ME_URL) return Response.json({ account });
    assert.equal(url.searchParams.get("wallet"), address);
    summarySignal = init?.signal ?? undefined;
    return response.promise;
  });
  warmWalletSummary(current, candidate, async () => "target");
  const verified = verifiedIdentity(address);
  await stageWalletReads(current, candidate, async () => "target", new AbortController().signal, Promise.resolve(verified), ACCOUNT.account_id);
  const key = queryKeys.me.walletIdentity(walletIdentityScope({ sessionIdentity: "target", callsign: account.callsign }));
  assert.equal(client.getQueryData(key), verified.wallet);
  assert.equal(client.getQueryState(key)?.dataUpdatedAt, verifiedAt);
  assert.equal(current.getQueryData(key), undefined);
  assert.deepEqual(calls.sort(), [SOCIAL_ME_URL, SOCIAL_ME_URL + "/portfolio"]);
  const target = queryKeys.me.account("target");
  assert.deepEqual(client.getQueryData(target), { status: "ready", account });
  assert.equal(current.getQueryData(target), undefined);
  assert.equal(client.getQueryData(queryKey), undefined);
  assert.equal(summarySignal?.aborted, false);
  client.clear();
  assert.equal(summarySignal?.aborted, true);
  response.resolve(Response.json({}));
});

test("switching without a balance observer only reads me and never creates an account or stages a mismatch", async (t) => {
  const client = new QueryClient();
  const current = new QueryClient();
  const candidate = { address: `0x${"b".repeat(64)}`, sessionIdentity: "wallet", client };
  const read = (identity = Promise.resolve(verifiedIdentity(candidate.address, "wallet"))) => stageWalletReads(current, candidate, async () => null, new AbortController().signal, identity, ACCOUNT.account_id);
  const responses = [Response.json({ account: null }), Response.json({ account: ACCOUNT }), new Response(null, { status: 401 })];
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    calls.push((init?.method ?? "GET") + " " + url);
    return responses.shift();
  });
  await assert.rejects(read(), SwitchWalletChanged);
  const identity = Promise.withResolvers<ReturnType<typeof verifiedIdentity>>();
  const pending = read(identity.promise);
  await new Promise<void>((resolve) => setImmediate(resolve));
  identity.resolve(verifiedIdentity(candidate.address, "wallet"));
  await assert.rejects(pending, SwitchWalletChanged);
  await assert.rejects(read(), { httpStatus: 401 });
  assert.deepEqual(calls, Array(3).fill("GET " + SOCIAL_ME_URL));
  assert.equal(client.getQueryCache().getAll().length, 0);
});

test("a matching address from the wrong signer never seeds the new identity", async (t) => {
  const client = new QueryClient();
  const address = `0x${"b".repeat(64)}`;
  const candidate = { address, sessionIdentity: "wallet", client };
  const account = { ...ACCOUNT, wallets: [{ address, kind: "external", linked_at_ms: 0 }] };
  t.mock.method(globalThis, "fetch", async () => Response.json({ account }));
  await assert.rejects(stageWalletReads(new QueryClient(), candidate, async () => null,
    new AbortController().signal, Promise.resolve(verifiedIdentity(address, "privy")), ACCOUNT.account_id), SwitchWalletChanged);
  assert.equal(client.getQueryCache().getAll().length, 0);
});

test("a cold Privy mapping is checked again only after wallet verification succeeds", async (t) => {
  const client = new QueryClient();
  const address = `0x${"a".repeat(64)}`;
  const candidate = { address, sessionIdentity: "target", client };
  const linked = { ...ACCOUNT, wallets: [{ address, kind: "embedded", linked_at_ms: 0 }] };
  let saved = false;
  const calls: boolean[] = [];
  t.mock.method(globalThis, "fetch", async () => {
    calls.push(saved);
    return Response.json({ account: saved ? linked : ACCOUNT });
  });
  const identity = Promise.withResolvers<ReturnType<typeof verifiedIdentity>>();
  const pending = stageWalletReads(new QueryClient(), candidate, async () => "target", new AbortController().signal, identity.promise, ACCOUNT.account_id);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [false]);
  saved = true;
  identity.resolve(verifiedIdentity(address));
  await pending;
  assert.deepEqual(calls, [false, true]);
  assert.deepEqual(client.getQueryData(queryKeys.me.account("target")), { status: "ready", account: linked });
  client.clear();
});

test("wallet previews hold only recent display data for one user, session and address", async (t) => {
  const source = new QueryClient();
  const next = new QueryClient();
  t.after(() => { source.clear(); next.clear(); });
  const now = Date.now();
  const summary = [...queryKeys.me.portfolioRead(), "wallet", "a"];
  const full = [...queryKeys.me.portfolioRead(undefined, false), "wallet", "a"];
  const ready = { wallet_sync: { status: "ready" }, balances: { sui: { atoms: "1000" } }, pnl: "private" };
  const save = () => rememberWallet(source, next, "user", "wallet", "a");
  const read = () => previewWallet(next, "user", "wallet", "a").snapshot;
  source.setQueryData(summary, ready, { updatedAt: now - 30_000 });
  save();
  assert.equal(read(), undefined);
  source.setQueryData(summary, { ...ready, wallet_sync: { status: "stale" } });
  save();
  assert.equal(read(), undefined);
  source.setQueryData(summary, ready, { updatedAt: now });
  source.setQueryData(full, { ...ready, coins: [{ coin_type: "KSTL", balance: "4" }, { coin_type: "USD", balance: "0" }] });
  save();
  assert.deepEqual(read(), { sui: "1000", positions: ["KSTL"], expiresAt: now + 30_000 });
  assert.equal(previewWallet(next, "user", "wallet", "b").snapshot, undefined);
  assert.equal(previewWallet(next, "other", "wallet", "a").snapshot, undefined);
  assert.equal(previewWallet(next, "user", "privy", "a").snapshot, undefined);
  assert.equal(next.getQueryData(summary), undefined);
  assert.equal(next.getQueryData(full), undefined);
  clearViewerQueries(next);
  assert.equal(read(), undefined);
  source.setQueryData(summary, { ...ready, wallet_sync: { status: "ready", checkpoint: "50" } });
  source.setQueryData(full, { ...ready, wallet_sync: { status: "ready", checkpoint: "49" }, coins: [] });
  save();
  assert.equal(read()?.positions, undefined, "a later response can still be behind the summary");
  clearViewerQueries(next);
  await source.invalidateQueries({ queryKey: summary });
  save();
  assert.equal(read(), undefined);
});

test("menu intent is debounced, expires, and cannot lend a summary to another session", async (t) => {
  const source = new QueryClient();
  const warmup = createWalletWarmup(source);
  const observer = new QueryObserver(source, {
    queryKey: [...queryKeys.me.portfolioRead(), "wallet", "a"], initialData: "prior", staleTime: Infinity,
  });
  const unsubscribe = observer.subscribe(() => {});
  t.after(() => { warmup.clear(); unsubscribe(); source.clear(); });
  const signals: AbortSignal[] = [];
  t.mock.method(globalThis, "fetch", async (_input: string, init: RequestInit) => {
    signals.push(init.signal!);
    return new Promise<Response>(() => {});
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const intent = async () => {
    warmup.schedule("b", "privy", async () => "token");
    t.mock.timers.tick(101);
    await new Promise<void>(resolve => setImmediate(resolve));
  };
  warmup.schedule("b", "privy", async () => "token");
  warmup.cancelIntent();
  t.mock.timers.tick(120);
  await intent();
  await intent();
  assert.equal(signals.length, 1);
  assert.equal(signals[0]?.aborted, false);
  t.mock.timers.tick(5_001);
  assert.equal(signals[0]?.aborted, true);
  await intent();
  const other = warmup.take("b", "wallet");
  assert.equal(signals[1]?.aborted, true);
  assert.equal(other.getQueryCache().getAll().length, 0);
  other.clear();
  await intent();
  const target = warmup.take("b", "privy");
  warmup.clear();
  assert.equal(signals[2]?.aborted, false);
  target.clear();
  assert.equal(signals[2]?.aborted, true);
});

test("a matching wallet cannot switch into a different Blast account", async (t) => {
  const client = new QueryClient();
  const address = `0x${"b".repeat(64)}`;
  const account = { ...ACCOUNT, wallets: [{ address, kind: "external", linked_at_ms: 0 }] };
  t.mock.method(globalThis, "fetch", async () => Response.json({ account }));
  await assert.rejects(stageWalletReads(new QueryClient(), { address, sessionIdentity: "wallet", client },
    async () => null, new AbortController().signal, Promise.resolve(verifiedIdentity(address, "wallet")),
    "00000000-0000-4000-8000-000000000022"), SwitchWalletChanged);
  assert.equal(client.getQueryCache().getAll().length, 0);
});
