import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { installTestDom, isOff, setInputValue, testEvent } from "../../../test/fixtures/social/test-dom.ts";
const { document } = installTestDom();
const globals = globalThis as unknown as { creationWallet: Record<string, unknown> };
globals.creationWallet = { wallet: null, walletLoading: true, viewer: { signedIn: false, sessionPending: true }, node: null, busy: false, fee: null };
const hooks = registerHooks({ resolve(specifier, context, next) {
  if (specifier === "#web/components/vesting/use-vesting-wallet.tsx") return { shortCircuit: true, url: "data:text/javascript,export function useVestingWallet(){return globalThis.creationWallet}" };
  if (specifier === "next/navigation") return { shortCircuit: true, url: 'data:text/javascript,export function useRouter(){return {push(){}}};export function usePathname(){return "/vesting/new"}' };
  return next(specifier, context);
} });
const { CreateVesting } = await import("#web/app/(app)/vesting/new/CreateVesting.tsx");
hooks.deregister();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { SuiGrpcClient } = await import("@mysten/sui/grpc");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { QueryClient } = await import("@tanstack/react-query");

test("coin links preselect any coin without setting an amount or trusting a ticker", async t => {
  const { listedCoins } = await import("@blast/core/modules/social/coins/coin-catalog.ts");
  const container = document.createElement("div");
  const root = createRoot(container);
  const client = new QueryClient();
  t.after(async () => { await act(() => root.unmount()); client.clear(); });
  for (const symbol of ["BROOK", "OLDIE", "unknown"]) {
    const coin = listedCoins().find(item => item.symbol === symbol);
    await act(() => root.render(<QueryProvider client={client}><CreateVesting key={symbol} initialCoin={coin?.coinType ?? "BROOK"} /></QueryProvider>));
    assert.equal(container.querySelector("#vesting-coin")?.getAttribute("aria-label"), coin ? "Change coin, " + symbol : "Select coin");
  }
  // A Blast coin is outside the catalog: its chain metadata, not the link, sets precision.
  const joey = "0x" + "a".repeat(64) + "::joey::JOEY";
  client.setQueryData(["blast", "vesting-coin", joey], { ...listedCoins()[0], key: joey, coinType: joey, symbol: "JOEY", decimals: 6, metadataAvailable: true, atoms: 0n, amount: 0, iconUrl: null, round: false, price: null, value: null, presale: null });
  await act(() => root.render(<QueryProvider client={client}><CreateVesting key={joey} initialCoin={joey} /></QueryProvider>));
  assert.equal(container.querySelector("#vesting-coin")?.getAttribute("aria-label"), "Change coin, JOEY");
});

test("restoring a signed-in session never offers sign-in; helpers settle without example data", async t => {
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const render = () => root.render(<QueryProvider client={client}><CreateVesting /></QueryProvider>);
  t.after(async () => { await act(() => root.unmount()); client.clear(); container.remove(); });
  await act(render);
  assert.doesNotMatch(container.textContent!, /Sign in/);
  const button = () => container.querySelector("#vesting-review")!;
  assert.equal(button().nextElementSibling?.textContent, "Checking your wallet", "read out, not shown");
  assert.ok(isOff(button()));
  assert.ok(container.querySelector('[aria-label="Checking network fee"]'));
  globals.creationWallet = { ...globals.creationWallet, wallet: "fixture-wallet", walletLoading: false, fee: "sponsored", viewer: { signedIn: true, sessionPending: false } };
  client.setQueryData(["blast", "me", "vesting-coins", "fixture-wallet"], []);
  await act(render);
  assert.equal(container.querySelector('[aria-label="Coin details"]'), null, "coin facts wait for a selected coin");
  assert.equal(button().textContent, "Select a coin");
  assert.match(container.textContent!, /Network gas is paid by Blast/);
  assert.doesNotMatch(container.textContent!, /Available 0|Sign in/);
});

test("the main button names the first thing to fill in or fix, and a press goes there", async t => {
  const { listedCoins } = await import("@blast/core/modules/social/coins/coin-catalog.ts");
  const brook = listedCoins().find(item => item.symbol === "BROOK")!;
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  t.after(async () => { await act(() => root.unmount()); client.clear(); container.remove(); });
  t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => undefined));
  const retryWallet = t.mock.fn();
  const signedIn = { wallet: `0x${"a".repeat(64)}`, walletLoading: false, walletError: false, retryWallet, fee: "sponsored", busy: false, node: null, viewer: { signedIn: true, sessionPending: false } };
  const render = (wallet: Record<string, unknown>) => {
    globals.creationWallet = wallet;
    return act(() => root.render(<QueryProvider client={client}><CreateVesting initialCoin={brook.coinType} /></QueryProvider>));
  };
  const button = () => container.querySelector<HTMLButtonElement>("#vesting-review")!;
  const type = (field: string, value: string) => act(async () => {
    const input = container.querySelector<HTMLInputElement>(`#vesting-${field}`)!;
    setInputValue(input, value);
    input.dispatchEvent(testEvent("input", { bubbles: true }));
  });

  await render({ ...signedIn, wallet: null, viewer: { signedIn: false, sessionPending: false } });
  assert.equal(button().textContent, "Sign in");
  await render({ ...signedIn, wallet: null, walletError: true });
  assert.equal(button().textContent, "Your wallet didn’t load. Try again");
  await act(async () => button().click());
  assert.equal(retryWallet.mock.callCount(), 1);

  await render(signedIn);
  assert.equal(button().textContent, "Enter an amount");
  await act(async () => button().click());
  assert.equal(document.activeElement?.id, "vesting-total");
  assert.ok(container.querySelector("#vesting-total-error"), "the field is marked once it is asked for");
  await type("total", "0.0000001");
  assert.equal(button().textContent, "Check the amount", "BROOK has six decimals");
  await type("total", "5");
  assert.equal(button().textContent, "Add a recipient");
  await type("beneficiary", "0x12");
  assert.equal(button().textContent, "Use a 0x address or name.sui");
  const lookup = t.mock.method(SuiGrpcClient.prototype, "resolveNameServiceAddress", async () => ({ address: "0x" + "c".repeat(64) }));
  const beneficiary = container.querySelector<HTMLInputElement>("#vesting-beneficiary")!;
  await act(async () => beneficiary.focus());
  await type("beneficiary", "@alice");
  await act(async () => beneficiary.blur());
  assert.deepEqual([beneficiary.value, button().textContent, container.querySelector("#vesting-beneficiary-error")?.textContent],
    ["@alice", "Use a 0x address or name.sui", "Use a 0x address or name.sui"]);
  assert.equal(lookup.mock.callCount(), 0, "on Blast @alice is a trader, and alice.sui can be somebody else");
  await type("beneficiary", "0x" + "b".repeat(64));
  assert.equal(button().textContent, "Choose a start date");

  const enter = (repeat: boolean) => {
    const event = new window.KeyboardEvent("keydown", { key: "Enter", repeat, bubbles: true, cancelable: true });
    container.querySelector("#vesting-total")!.dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.deepEqual([enter(false), enter(true)], [false, true], "a held Enter presses the button once");
});
