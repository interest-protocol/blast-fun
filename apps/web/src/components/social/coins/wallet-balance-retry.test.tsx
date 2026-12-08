import assert from "node:assert/strict";
import test from "node:test";
import { normalizeStructTag } from "@mysten/sui/utils";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

installTestDom();

const { act, useEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { onlineManager } = await import("@tanstack/react-query");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("../SignInGate");
const { useWalletCoinBalance, walletCoinBalanceQuery } = await import("./use-wallet-coin-balance");

const ADDRESS = `0x${"a".repeat(64)}`;
const USDC = normalizeStructTag("0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC");
const token = async () => "token";

function Probe({ seen }: Readonly<{ seen: string[] }>) {
  const balance = useWalletCoinBalance(ADDRESS, USDC, true);
  useEffect(() => void seen.push(balance.status));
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
  client.setQueryData(walletCoinBalanceQuery(ADDRESS, USDC, token).queryKey, { atoms: 9n, asOfMs: 1 }, { updatedAt: 1 });
  const seen: string[] = [];
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn getAccessToken={token}><Probe seen={seen} /></SocialViewerProvider>)));
  const key = walletCoinBalanceQuery(ADDRESS, USDC, token).queryKey;
  await waitFor(() => client.getQueryState(key)?.fetchStatus === "paused", "the balance retry pauses offline");
  assert.equal(seen.at(-1), "loading");
  await act(async () => root.unmount());
  onlineManager.setOnline(true);
  await settleQueries(client).catch(() => undefined);
});
