import assert from "node:assert/strict";
import test from "node:test";

import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import type { HistoryRecord } from "@blast/core/web/contracts/history.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { coinsByIdsQuery } = await import("../coin-home/home-client.ts");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { SocialAccountContext } = await import("../use-social-account.ts");
const { HistoryScreen } = await import("./HistoryScreen.tsx");

const type = (digit: string, name: string) => `0x${digit.repeat(64)}::coin::${name}`;
const [LOGO, PLAIN] = [type("1", "LOGO"), type("2", "PLAIN")];

test("a visited coin's tile waits for its logo, and keeps it without a price", async (t) => {
  t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => undefined));
  const client = createTestQueryClient({ queries: { gcTime: Infinity, staleTime: Infinity } });
  const visits: HistoryRecord[] = [LOGO, PLAIN].map(key => ({ at: Date.now(), visit: { kind: "coin", key, symbol: key.split("::")[2]!, price: null, presaleId: null } }));
  client.setQueryData(queryKeys.me.history("me"), visits);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider callsign="jose" getAccessToken={async () => "token"} signedIn>
      <SocialAccountContext value={{ status: "ready", account: { account_id: "me" }, refresh: () => undefined } as never}>
        <ToastProvider><HistoryScreen exportAction={null} initialTab="coins" transactions={null} /></ToastProvider>
      </SocialAccountContext>
    </SocialViewerProvider>)));
  const marks = await waitFor(() => {
    const all = [...container.querySelectorAll("[data-coin-mark]")];
    return all.length === 2 && all;
  }, "both visits");
  assert.deepEqual(marks.map(mark => mark.innerHTML), ["", ""], "no letter while the coins are read");

  // No price in the answer: the logo stands all the same.
  const coin = { coin_type: LOGO, presale_id: null, lifecycle: "migrated", decimals: 6, icon_url: "https://example.com/logo.png", price_usd: null, price_as_of_ms: null, curve: null, live_inputs: null };
  await act(async () => {
    client.setQueryData(coinsByIdsQuery([LOGO, PLAIN], "24h", 1, "market").queryKey, {
      coins: [coin, { ...coin, coin_type: PLAIN, icon_url: null }] as unknown as HomeCoin[], excluded: [], missing: [], as_of: { checkpoint: "1", timestamp_ms: Date.now() },
    } as never);
  });
  await waitFor(() => container.querySelector("[data-coin-mark] img")?.getAttribute("src") === coin.icon_url, "its logo");
  assert.equal(container.querySelectorAll("[data-coin-mark]")[1]?.textContent, "P");
});
