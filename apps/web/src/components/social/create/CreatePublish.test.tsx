import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { SOCIAL_WALLET_PATH } from "@blast/core/modules/social/contracts/coins.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { SocialViewerProvider } = await import("../SignInGate");
const { ShellActionsProvider, useShellAction } = await import("../../blast-ui/shell-actions");
const { setShellPref } = await import("../../blast-ui/use-shell-prefs");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { createStore, useCreateState } = await import("./create-store");
const { CreatePublish } = await import("./CreatePublish");

const WALLET = `0x${"e1".padStart(64, "0")}`;

test("Publish waits for the wallet and its balance, asks for funds without giving a hidden one away, and reopens a started publish", async (t) => {
  const client = createTestQueryClient();
  const container = dom.document.createElement("div");
  // Balances are hidden on the page's root.
  container.setAttribute("data-blast-ui", "");
  dom.document.body.append(container);
  const root = createRoot(container);
  let atoms = "3250000000";
  const first = Promise.withResolvers<void>();
  const published: string[] = [];
  const deposits: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const { pathname, searchParams } = new URL(String(input), "https://blast.test");
    assert.equal(pathname, SOCIAL_WALLET_PATH);
    if (searchParams.get("identity") === "1") return Response.json({ address: WALLET, signer: "wallet", fee: "sponsored", coins: null, as_of_ms: Date.now() });
    assert.equal(searchParams.get("balance_coin"), SUI_COIN_TYPE);
    await first.promise;
    return Response.json({ address: WALLET, coin_type: SUI_COIN_TYPE, atoms, as_of_ms: Date.now() });
  };
  t.after(async () => {
    setShellPref("amountsHidden", false);
    await act(async () => root.unmount());
    client.clear(); container.remove(); createStore.reset(); globalThis.fetch = realFetch;
  });
  createStore.reset({ phase: "ready", publish: { available: true }, presaleFeeMist: 10_000_000_000n, step: "review", selfAddress: WALLET });
  function Page() {
    useShellAction("openDeposit", () => { deposits.push("open"); });
    return <CreatePublish issues={[]} onPublish={() => published.push("go")} state={useCreateState()} />;
  }
  const button = () => container.querySelector("button")!;
  const line = () => container.querySelector('[role="status"][id$="-reason"]')!.textContent;
  const settle = () => act(async () => { await settleQueries(client); });
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn getAccessToken={async () => "token"}><ShellActionsProvider><Page /></ShellActionsProvider></SocialViewerProvider>)));
  assert.equal(button().getAttribute("aria-busy"), "true", "the button is not offered before the balance is known");
  await act(async () => button().click());
  assert.deepEqual(published, []);

  first.resolve();
  await settle();
  assert.equal(button().textContent, "Add funds");
  assert.equal(line(), "Add 6.75 SUI to continue.");
  await act(async () => button().click());
  assert.deepEqual([deposits.length, published.length], [1, 0]);
  await act(async () => setShellPref("amountsHidden", true));
  assert.equal(line(), "Add funds to continue.");
  assert.doesNotMatch(container.textContent!, /3\.25|6\.75/);

  atoms = "10000000000";
  await act(async () => { await client.invalidateQueries(); });
  await settle();
  assert.equal(button().textContent, "Publish for 10 SUI");
  await act(async () => button().click());
  assert.deepEqual(published, ["go"]);

  // Closing the sheet of a started publish must not leave the page without a way back to it.
  await act(async () => createStore.set({ publishLocked: true, reviewOpen: false }));
  assert.equal(button().textContent, "View progress");
  await act(async () => button().click());
  assert.equal(createStore.get().reviewOpen, true);
  assert.deepEqual(published, ["go"]);
});
