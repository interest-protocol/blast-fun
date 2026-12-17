import assert from "node:assert/strict";
import test from "node:test";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const COIN = "0x1::manifest::MANIFEST";

test("a listed coin's thesis box posts on the viewer's trade from the last 24 hours, and says how to get one otherwise", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { SocialViewerProvider } = await import("../SignInGate.tsx");
  const { ListedThesisPost } = await import("./ListedThesisPost.tsx");
  let trades: readonly Record<string, unknown>[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "https://blast.test");
    assert.equal(url.pathname, "/api/social/me/home/trades");
    const to = Number(url.searchParams.get("to_ms"));
    return Response.json({ coin_type: COIN, from_ms: Number(url.searchParams.get("from_ms")), to_ms: to, min_usd: null, trades, truncated: false,
      as_of: { checkpoint: 1, timestamp_ms: to, lag_ms: 0 } });
  });
  const render = async (signedIn: boolean) => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(withQueryClient(createTestQueryClient(),
      <SocialViewerProvider signedIn={signedIn} sessionIdentity="s" callsign="jose" getAccessToken={async () => "token"}>
        <ListedThesisPost coinType={COIN} symbol="MANIFEST" onPosted={() => {}} />
      </SocialViewerProvider>)));
    return { host, unmount: () => act(() => root.unmount()) };
  };

  const visitor = await render(false);
  assert.match(visitor.host.textContent ?? "", /Sign in to post a thesis/);
  await visitor.unmount();

  const none = await render(true);
  await waitFor(() => /Buy or sell MANIFEST to post a thesis/.test(none.host.textContent ?? ""), "the how-to note");
  await none.unmount();

  const now = Date.now();
  trades = [{ entry_id: "a:10:0:0:0", digest: "d", timestamp_ms: now - 2 * 3_600_000, side: "buy", coin_atoms: "1", quote_atoms: "1", usd: "1.00",
    actor: { type: "address", address: "0x" + "a".repeat(64), short: "0xaaaa…aaaa" } }];
  const recent = await render(true);
  await waitFor(() => /Your buy · 2h ago/.test(recent.host.textContent ?? ""), "the recent trade");
  assert.ok([...recent.host.querySelectorAll("button")].some(button => button.textContent === "Post a thesis"));
  await recent.unmount();
});
