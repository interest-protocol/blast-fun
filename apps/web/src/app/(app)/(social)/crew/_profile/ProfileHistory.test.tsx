import assert from "node:assert/strict";
import test from "node:test";
import type { UseSocialAccount } from "#web/components/social/use-social-account.ts";
import { installTestDom, waitFor } from "../../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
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

for (const empty of [true, false]) {
  test(`Profile History keeps CSV separate from browsing with ${empty ? "empty" : "populated"} likes`, async t => {
    const client = createTestQueryClient({ queries: { gcTime: Infinity } });
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    t.after(async () => { await act(async () => root.unmount()); host.remove(); client.clear(); });
    const requests: string[] = [];
    const at = Date.now() - 65 * 60_000;
    const address = "0x" + "b".repeat(64);
    t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      requests.push(url);
      if (url === "/api/social/me/history") return Response.json({ scope: "blast_activity", events: [], next: null });
      if (url.endsWith("/likes?artwork=1")) return Response.json({ owner, likes: empty ? [] : [
        { at, id: "m:abc", author: "kai", text: "Breakout", symbol: "QSUI",
          artwork: { presaleId: address, coinType: address + "::coin::QSUI", iconUrl: "https://i.blast.test/qsui.png" } },
        { at, id: "a:xyz", author: null, text: "", symbol: null },
      ] });
      return Response.json({ owner, records: [
        { at, visit: { kind: "profile", key: "trader" } }, { at, visit: { kind: "wallet", key: address } },
      ] });
    });
    await act(async () => root.render(<QueryProvider client={client}>
      <SocialViewerProvider signedIn callsign="kai" accountId={owner}>
        <SocialAccountContext value={account}><ProfileHistory /></SocialAccountContext>
      </SocialViewerProvider>
    </QueryProvider>));
    const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    assert.deepEqual(tabs.map(tab => tab.textContent), ["Visited", "Likes", "Transactions"]);
    assert.equal(host.querySelector("h1")?.textContent, "History");
    assert.equal(host.querySelector('[aria-selected="true"]')?.textContent, "Transactions");
    await waitFor(() => host.textContent?.includes("No activity yet"), "first list", 4000);
    assert.deepEqual(requests, ["/api/social/me/history"]);
    await act(async () => tabs[0]!.click());
    await waitFor(() => host.textContent?.includes("No coins visited yet"), "coins", 4000);
    const visited = () => [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Visited"] [role="radio"]')];
    assert.deepEqual(visited().map(choice => [choice.textContent, choice.getAttribute("aria-checked")]), [["Coins", "true"], ["Wallets", "false"]]);
    const wallets = visited()[1]!;
    await act(async () => { wallets.focus(); wallets.click(); });
    assert.equal(document.activeElement === wallets, true, "the switch keeps the keyboard's place");
    await waitFor(() => host.textContent?.includes("@trader"), "profile visit", 4000);
    // Every tab draws the same row: a name that opens it, a line under it, and a figure.
    const rowOf = (href: string) => host.querySelector(`a[href="${href}"]`)!.closest('[data-slot="data-row"]')!;
    const wallet = rowOf("/wallet/" + address);
    assert.equal(wallet.querySelector("a")!.getAttribute("title"), address);
    assert.match(wallet.textContent!, /Wallet1h ago$/);
    assert.equal(wallet.querySelector('button[aria-label^="Copy the full address"]') === null, false);
    assert.match(rowOf("/@trader").textContent!, /@traderProfile1h ago$/);
    assert.equal(host.querySelector('input[type="search"]')?.getAttribute("aria-label"), "Search wallets");
    assert.doesNotMatch(host.textContent!, /Export CSV/);
    await act(async () => tabs[1]!.click());
    await waitFor(() => host.textContent?.includes(empty ? "No likes yet" : "Breakout"), "liked entries", 4000);
    if (!empty) {
      const post = rowOf("/p/m-abc");
      assert.match(post.textContent!, /@kaiBreakoutQSUI1h ago$/);
      assert.equal(post.querySelector("[data-coin-mark] img")?.getAttribute("src"), "https://i.blast.test/qsui.png");
      assert.match(rowOf("/p/a-xyz").textContent!, /Post—1h ago$/);
      assert.equal(host.querySelector('button[aria-label^="Remove"]'), null);
    }
    assert.equal(visited().length, 0, "Likes is one list");
    await act(async () => tabs[0]!.click());
    assert.equal(visited()[1]!.getAttribute("aria-checked"), "true", "Visited opens on the list last seen there");
    await act(async () => tabs[2]!.click());
    await waitFor(() => host.textContent?.includes("No activity yet"), "transactions", 4000);
    assert.match(host.textContent!, /Export CSV/);
    assert.doesNotMatch(host.textContent!, /Clear browsing history/);
    assert.equal(host.querySelector('input[type="search"]')?.getAttribute("aria-label"), "Search transactions");
  });
}

test("legacy History bookmarks follow the current viewer without rendering a second list", () => {
  function destination(viewer: UseSocialAccount, expected: string) {
    assert.throws(() => renderToStaticMarkup(<SocialAccountContext value={viewer}><HistoryPage /></SocialAccountContext>),
      (error: unknown) => error instanceof Error && "digest" in error && String(error.digest).includes(`;replace;${expected};`));
  }
  destination(account, "/@kai#history");
});

test("guest History keeps device visits accessible on the Visited tab", () => {
  const guest = { status: "signed_out", account: null, refresh() {} } as const;
  const html = renderToStaticMarkup(<SocialAccountContext value={guest}><HistoryPage /></SocialAccountContext>);
  assert.match(html, /aria-label="Search coins"/);
  assert.doesNotMatch(html, /id="history-visited-panel"[^>]*hidden|Export CSV/);
});
