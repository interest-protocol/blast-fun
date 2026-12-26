import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import { BLAST_DEPLOYMENTS } from "@interest-protocol/blast-sdk/deployments";
import { normalizeSuiAddress } from "@mysten/sui/utils";
import { createTestQueryClient, settleQueries } from "#web/lib/query/test-client.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

// Mock only the boundary reads and the signer. Render the real panel, query
// lifecycle, split formatting and editor without opening a wallet prompt.
const fees = new URL("./pool-fee-split.ts", import.meta.url).href;
const mocks = new Map([
  ["with-coin-signer.tsx", "export const withCoinSigner = Component => Component;"],
  ["CoinTradeSignerProvider.tsx", "export const useCoinTradeWallet = () => globalThis.feeViewer;"],
  ["LaunchpadSignerProvider.tsx", "export const useLaunchpadSigners = () => ({current: () => globalThis.feeViewer});"],
  ["SignInGate.tsx", "export const useSocialViewer = () => ({}); export const useCaptureViewerScope = () => () => () => true;"],
  ["coins-client.ts", 'export const fetchWalletIdentity = async () => ({status:"ok", body:{address:globalThis.activeFeeAddress,signer:"external"}});'],
  ["pool-fee-split.ts", `export * from "${fees}"; export const readPoolFeeSplit = async () => globalThis.feeState;`],
]);
registerHooks({ resolve(specifier, context, next) {
  if (context.parentURL?.endsWith("/bonding/CoinPoolFeeSplit.tsx")) {
    const mock = mocks.get(specifier.split("/").at(-1) ?? "");
    if (mock) return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(mock) };
  }
  return next(specifier, context);
} });

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { CoinPoolFeeSplit } = await import("./CoinPoolFeeSplit.tsx");

test("visitors can inspect scheduled splits and only current fee owners can manage them", async (t) => {
  const first = normalizeSuiAddress("0x2");
  const second = normalizeSuiAddress("0x3");
  const client = createTestQueryClient();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const chain = globalThis as typeof globalThis & {
    feeViewer?: { identity: string; address: string; kind: string; pending: boolean } | null;
    activeFeeAddress?: string | null;
    feeState?: unknown;
  };
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    delete chain.feeViewer;
    delete chain.activeFeeAddress;
    delete chain.feeState;
  });
  const split = { routes: [{ destination: { kind: "Owner" }, bps: 7000n }, { destination: { kind: "HolderRewards" }, bps: 3000n }] };
  const manifest = BLAST_DEPLOYMENTS.mainnet;
  assert.ok(manifest);
  const config = { network: "mainnet", manifest, baseUrl: "http://localhost:8700", mode: "production" } as const;
  async function render(address: string | null, owner: string, pending = true, active = address) {
    chain.activeFeeAddress = active;
    chain.feeViewer = address ? { identity: address, address, kind: "external", pending: false } : null;
    chain.feeState = { owner, vault: {
      protocolBps: { quote_bps: 0n, meme_bps: 0n }, feeSplit: split, feeSplitDelayMs: 1000n,
      pendingFeeSplit: pending ? { value: split, ready_at_ms: 5n, delay_ms: 1n } : null,
    } };
    await act(async () => root.render(
      <QueryProvider client={client}>
        <CoinPoolFeeSplit launchId={normalizeSuiAddress("0x5")} open privyAppId={null} nonce="" config={config} memeSymbol="TEST" quoteSymbol="SUI" />
      </QueryProvider>,
    ));
    await act(async () => { await client.invalidateQueries(); await settleQueries(client); });
  }
  const buttons = () => Array.from(container.querySelectorAll("button")).map(button => button.textContent);
  const edit = () => act(async () => { container.querySelector("button")!.click(); await settleQueries(client); });
  for (const viewer of [null, second, first]) {
    await render(viewer, first);
    assert.match(container.textContent, /Scheduled split/);
    assert.match(container.textContent, /Holder rewards/);
    assert.deepEqual(buttons(), viewer === first ? ["Apply split", "Cancel change"] : []);
  }
  await render(second, first, false);
  assert.deepEqual(buttons(), []);
  await render(first, first, false, second);
  assert.deepEqual(buttons(), ["Edit split"]);
  await edit();
  assert.equal(container.querySelector("input"), null, "another tab switched wallets before opening");
  await render(first, first, false);
  await edit();
  const share = container.querySelector("input")!;
  assert.ok(share);
  const enter = (repeat: boolean) => !share.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", repeat, bubbles: true, cancelable: true }));
  assert.deepEqual([enter(false), enter(true)], [false, true], "a held Enter schedules once");
  await render(second, second, false);
  assert.equal(container.querySelector("input"), null, "the new owner must open a fresh draft");
  assert.deepEqual(buttons(), ["Edit split"]);
});
