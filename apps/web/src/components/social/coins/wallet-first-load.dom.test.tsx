import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { normalizeStructTag } from "@mysten/sui/utils";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

installTestDom();

const { act, useEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { onlineManager } = await import("@tanstack/react-query");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider, useCaptureViewerScope } = await import("../SignInGate");
const { useWalletCoinBalance, walletCoinBalanceQuery, walletCoinBalanceReader } = await import("./use-wallet-coin-balance");
const { readViewerWallet } = await import("./wallet-read");
const { queryKeys } = await import("#web/lib/query/keys.ts");

const ADDRESS = `0x${"a".repeat(64)}`;
const USDC = normalizeStructTag("0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC");
const token = async () => "token";

/** Records each render's balance status beside the read's fetch status at that render. */
function Probe({ seen, fetchStatus }: Readonly<{ seen: string[]; fetchStatus: () => string | undefined }>) {
  const balance = useWalletCoinBalance(ADDRESS, USDC, true);
  useEffect(() => void seen.push(`${balance.status}:${fetchStatus()}`));
  return <i>{balance.status}</i>;
}

test("a balance whose re-read failed and is waiting to retry offline is not shown as ready from the old number", async (t) => {
  t.after(() => onlineManager.setOnline(true));
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    if (!String(input).includes("balance_coin")) return Response.json({ error: { code: "not_found" } }, { status: 404 });
    // The connection drops with the first answer: the quiet retry waits for it to come back.
    onlineManager.setOnline(false);
    return Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
  });
  const client = createTestQueryClient({ queries: { retryDelay: 0 } });
  const key = walletCoinBalanceQuery(ADDRESS, USDC, token).queryKey;
  client.setQueryData(key, { atoms: 9n, asOfMs: 1, revision: 0 }, { updatedAt: 1 });
  const seen: string[] = [];
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn getAccessToken={token}><Probe seen={seen} fetchStatus={() => client.getQueryState(key)?.fetchStatus} /></SocialViewerProvider>)));
  // A render made while the retry is paused shows the balance as unconfirmed, never the old number as ready.
  const paused = await waitFor(() => seen.find((entry) => entry.endsWith(":paused")), "a render while the balance retry is paused offline");
  assert.equal(paused, "loading:paused");
  await act(async () => root.unmount());
  onlineManager.setOnline(true);
  await settleQueries(client).catch(() => undefined);
});

/** A viewer whose account can be switched; the press's first wallet read waits, and any read made again answers at once with the next account's wallet. */
async function switchingViewer(t: TestContext) {
  t.mock.method(globalThis, "fetch", async () => Response.json({ error: { code: "not_found" } }, { status: 404 }));
  const client = createTestQueryClient();
  const held: { capture?: () => () => boolean } = {};
  function Grab() {
    const capture = useCaptureViewerScope();
    useEffect(() => {
      held.capture = capture;
    });
    return null;
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const show = (owner: string) => act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn sessionIdentity="did:privy:a" accountId={owner} getAccessToken={token}><Grab /></SocialViewerProvider>)));
  t.after(() => act(async () => root.unmount()));
  await show("account-a");
  const capture = await waitFor(() => held.capture, "the viewer scope is captured");
  const press = () => capture();
  let reads = 0;
  const read = () => client.fetchQuery({
    queryKey: queryKeys.me.wallet(),
    queryFn: () => {
      reads += 1;
      return reads === 1 ? new Promise<{ address: string }>(() => undefined) : Promise.resolve({ address: "account-b" });
    },
  });
  return { client, show, read, press, capture, reads: () => reads };
}

test("an account switch during a press's wallet read answers null and never reads again for the ended viewer", async (t) => {
  const viewer = await switchingViewer(t);
  // Account A presses; the wallet read is out when the viewer becomes account B.
  const answer = readViewerWallet(viewer.press(), viewer.read);
  await waitFor(() => viewer.reads() === 1, "account A's wallet read is out");
  await viewer.show("account-b");
  assert.equal(await answer, null);
  assert.equal(viewer.reads(), 1, "the switch's cancel is not read again, so nothing refills the shared wallet entry");
  assert.equal(viewer.client.getQueryState(queryKeys.me.wallet()), undefined);
});

test("switching away and back during a press still answers null: the press belongs to the viewer of that moment", async (t) => {
  const viewer = await switchingViewer(t);
  const answer = readViewerWallet(viewer.press(), viewer.read);
  await waitFor(() => viewer.reads() === 1, "account A's wallet read is out");
  await viewer.show("account-b");
  await viewer.show("account-a");
  assert.equal(await answer, null);
});

test("a held commit's balance read fails when the account switches away and back before it answers", async (t) => {
  const viewer = await switchingViewer(t);
  let reads = 0;
  let answer: ((value: Response) => void) | undefined;
  t.mock.method(globalThis, "fetch", (input: RequestInfo | URL) => {
    if (!String(input).includes("balance_coin")) return Promise.resolve(Response.json({ error: { code: "not_found" } }, { status: 404 }));
    reads += 1;
    return new Promise<Response>((resolve) => { answer = resolve; });
  });
  const reader = walletCoinBalanceReader(viewer.client, token, viewer.capture);
  // Settled into a value at once: the switch rejects it before the assertion below runs.
  const release = reader.read(ADDRESS, USDC).then(() => "answered", (error: unknown) => error);
  await waitFor(() => reads === 1, "the release's balance read is out");
  await viewer.show("account-b");
  await viewer.show("account-a");
  answer?.(Response.json({ address: ADDRESS, coin_type: USDC, atoms: "580000", as_of_ms: 1 }));
  assert.ok(await release instanceof Error, "the release's balance read fails instead of answering for the account of the moment");
  assert.equal(reads, 1, "the switch's cancel is not read again");
});
