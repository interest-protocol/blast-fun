import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { FIXTURE_COINS } from "../../../../test/fixtures/social/coins/coins-fixture-model.ts";
import type { WalletCoinView } from "./coin-model.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { useCoinDetails } = await import("./coin-details.ts");

const refused = (code: number) => new Response(null, { headers: { "content-type": "application/grpc-web+proto", "grpc-status": String(code), "grpc-message": "no" } });
const [NOT_FOUND, UNAVAILABLE] = [5, 14];

test("only Sui saying that it has no such details makes a coin unknown for good; a failed read can be tried again", async (t) => {
  const asked: string[] = [];
  let answer = () => refused(UNAVAILABLE);
  t.mock.method(globalThis, "fetch", async (url: string | URL) => { asked.push(String(url)); return answer(); });
  const root = createRoot(document.createElement("div"));
  t.after(() => act(async () => root.unmount()));
  const client = createTestQueryClient();
  let view!: ReturnType<typeof useCoinDetails<WalletCoinView>>;
  function Form({ coin }: Readonly<{ coin: WalletCoinView }>) {
    view = useCoinDetails(coin, true);
    return null;
  }
  const show = (coin: WalletCoinView) => act(async () => root.render(withQueryClient(client, <Form coin={coin} />)));
  const known = FIXTURE_COINS[2]!;
  await show(known);
  assert.deepEqual([view.details, view.coin, asked], ["known", known, []], "a coin with its decimals asks nothing");
  const coin = { ...known, decimals: 0, metadataAvailable: false };
  await show(coin);
  assert.equal(view.details, "reading");
  await waitFor(() => view.details === "failed", "the failed read", 5_000);
  assert.match(asked[0]!, /GetCoinInfo$/);
  answer = () => refused(NOT_FOUND);
  await act(async () => view.retry());
  await waitFor(() => view.details === "none", "Sui's answer");
  assert.equal(view.coin, coin);
});

test("decimals that Sui has make the coin an ordinary one", async (t) => {
  const { suiNode } = await import("#web/lib/sui-address-input.ts");
  const node = await suiNode();
  t.mock.method(node.stateService, "getCoinInfo", async () => ({ response: { metadata: { decimals: 6 } } }));
  const root = createRoot(document.createElement("div"));
  t.after(() => act(async () => root.unmount()));
  let view!: ReturnType<typeof useCoinDetails<WalletCoinView>>;
  function Form() {
    view = useCoinDetails<WalletCoinView>({ ...FIXTURE_COINS[2]!, atoms: 1_500_000n, amount: 1_500_000, decimals: 0, metadataAvailable: false }, true);
    return null;
  }
  await act(async () => root.render(withQueryClient(createTestQueryClient(), <Form />)));
  await waitFor(() => view.details === "known", "the decimals");
  assert.deepEqual([view.coin.decimals, view.coin.amount, view.coin.metadataAvailable], [6, 1.5, true]);
});
