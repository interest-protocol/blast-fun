import assert from "node:assert/strict";
import test from "node:test";
import { normalizeStructTag } from "@mysten/sui/utils";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

installTestDom();

const { act, useEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { onlineManager } = await import("@tanstack/react-query");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider, useCaptureViewerScope } = await import("../SignInGate");
const { useWalletCoinBalance, walletCoinBalanceQuery } = await import("./use-wallet-coin-balance");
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
  client.setQueryData(key, { atoms: 9n, asOfMs: 1 }, { updatedAt: 1 });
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

test("a wallet read made again after an account switch's cancel answers null, not the next account's wallet", async (t) => {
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
  const tree = (owner: string) => withQueryClient(client, <SocialViewerProvider signedIn sessionIdentity="did:privy:a" accountId={owner} getAccessToken={token}><Grab /></SocialViewerProvider>);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(tree("account-a")));
  const answers: ((wallet: { address: string }) => void)[] = [];
  // Account A presses; the wallet read is out when the viewer becomes account B.
  const read = () => client.fetchQuery({
    queryKey: queryKeys.me.wallet(),
    queryFn: () => new Promise<{ address: string }>((resolve) => void answers.push(resolve)),
  });
  const answer = readViewerWallet(held.capture!, read);
  await waitFor(() => answers.length === 1, "account A's wallet read is out");
  await act(async () => root.render(tree("account-b")));
  // The switch's cancel made the read go again, now under account B.
  await waitFor(() => answers.length === 2, "the read made again after the switch");
  answers[1]!({ address: "account-b" });
  assert.equal(await answer, null);
  await act(async () => root.unmount());
});
