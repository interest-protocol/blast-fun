import assert from "node:assert/strict";
import test from "node:test";
import type { UseSocialAccount } from "#web/components/social/use-social-account.ts";
import { installTestDom, waitFor } from "../../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialAccountContext } = await import("#web/components/social/use-social-account.ts");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { ProfileHistory } = await import("./ProfileHistory.tsx");
const { default: HistoryPage } = await import("../../history/page.tsx");
const owner = "a0000000-0000-4000-8000-000000000001";
const account = { status: "ready", sessionStatus: "authenticated", refresh() {},
  account: { account_id: owner, callsign: "kai", wallets: [{ address: "0x" + "a".repeat(64) }] },
} as unknown as UseSocialAccount;

for (const embedded of [true, false]) {
  test((embedded ? "Profile History" : "/history") + " shares all tabs and keeps CSV separate from browsing", async t => {
    const client = createTestQueryClient({ queries: { gcTime: Infinity } });
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    t.after(async () => { await act(async () => root.unmount()); host.remove(); client.clear(); });
    const requests: string[] = [];
    t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      requests.push(url);
      if (url === "/api/social/me/history") return Response.json({ scope: "blast_activity", events: [], next: null });
      if (url.endsWith("/likes")) return Response.json({ owner, likes: [] });
      return Response.json({ owner, records: [{ at: Date.now(), visit: { kind: "profile", key: "trader" } }] });
    });
    await act(async () => root.render(<QueryProvider client={client}>
      <SocialViewerProvider signedIn callsign="kai" accountId={owner}>
        <SocialAccountContext value={account}>{embedded ? <ProfileHistory embedded /> : <HistoryPage />}</SocialAccountContext>
      </SocialViewerProvider>
    </QueryProvider>));
    const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    assert.deepEqual(tabs.map(tab => tab.textContent), ["Coins", "Wallets", "Likes", "Transactions"]);
    assert.equal(host.querySelector("h1")?.textContent, "History");
    assert.equal(host.querySelector('[aria-selected="true"]')?.textContent, embedded ? "Transactions" : "Coins");
    await waitFor(() => host.textContent?.includes(embedded ? "No activity yet" : "No coins visited yet"), "first list", 4000);
    assert.deepEqual(requests, [embedded ? "/api/social/me/history" : "/api/social/me/browsing-history"]);
    await act(async () => tabs[1]!.click());
    await waitFor(() => host.textContent?.includes("@trader"), "profile visit", 4000);
    assert.ok(host.querySelector('input[type="search"]'));
    assert.doesNotMatch(host.textContent!, /Export CSV/);
    await act(async () => tabs[2]!.click());
    await waitFor(() => host.textContent?.includes("No likes yet"), "liked entries", 4000);
    await act(async () => tabs[3]!.click());
    await waitFor(() => host.textContent?.includes("No activity yet"), "transactions", 4000);
    assert.match(host.textContent!, /Export CSV/);
    assert.doesNotMatch(host.textContent!, /Clear browsing history/);
    assert.equal(host.querySelector('input[type="search"]'), null);
  });
}
