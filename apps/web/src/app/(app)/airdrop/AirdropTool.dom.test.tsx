import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { type TestContext } from "node:test";

import type { Transaction } from "@mysten/sui/transactions";

import type { AirdropSendRequest } from "@blast/core/modules/social/contracts/airdrops.ts";
import type { AirdropRun } from "#web/components/airdrop/airdrop-run.ts";
import type { ShowToast } from "#web/components/blast-ui/Toasts.tsx";
import { installTransactionDelay, type DelayedTransaction } from "#web/components/social/transaction-delay.ts";
import { installTestDom, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { window } = installTestDom();
const { document } = window;

const SENDER = `0x${"5".repeat(64)}`;
const PIP = `0x${"7".repeat(64)}::pip::PIP`;
const wallet = (n: number) => `0x${String(n).padStart(64, "a")}`;

/** The wallet and the node, as the page sees them. `signs` false declines; `sameViewer` false: another account signed in since the press. */
const air = {
  signs: true,
  sameViewer: true,
  /** The wallet the page shows. */
  wallet: { address: SENDER, signer: "wallet" },
  paid: [] as string[][],
  toasts: [] as Parameters<ShowToast>[],
  coin: { key: PIP, coinType: PIP, symbol: "PIP", name: "Pip", decimals: 0, metadataAvailable: false, atoms: 1_000n, amount: 1_000, iconUrl: null, price: null, value: null, presale: null },
  chain: {
    async build(tx: Transaction) {
      tx.setGasPrice(1_000);
      tx.setGasBudget(2_000_000);
      tx.setGasPayment([]);
      tx.setExpiration({ ValidDuring: { minEpoch: "900", maxEpoch: "901", minTimestamp: null, maxTimestamp: null, chain: "4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S", nonce: 0 } });
      air.building = tx.getData().inputs.flatMap(({ Pure }) => (Pure ? [`0x${Buffer.from(Pure.bytes, "base64").toString("hex")}`] : []));
      return tx.build({ assumeSufficientAddressBalances: true });
    },
    epoch: async () => 900n,
    addressBalances: async () => ({ coin: 0n, sui: 0n }),
    execute: async () => { air.paid.push(air.building); return "success"; },
    status: async () => "missing",
  },
  building: [] as string[],
  /** What every browser of the wallet shares: the server's answer to each ask, and the asks. */
  server: (() => ({ status: "go" })) as (ask: AirdropSendRequest) => object,
  asks: [] as AirdropSendRequest[],
  /** The wallet signed in, or null; `switched` draws the page again. */
  sender: SENDER as string | null,
  switched: null as (() => void) | null,
  /** The wallets a coin's holders fill the list with. */
  holders: async (): Promise<string[]> => [],
};
globalThis.fetch = async (_input, init) => {
  const ask = JSON.parse(String(init?.body)) as AirdropSendRequest;
  air.asks.push(ask);
  return Response.json(await air.server(ask));
};
Object.assign(globalThis, { air });

const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const { AirdropStopped } = await import("#web/components/airdrop/airdrop-run.ts");
Object.assign(air, { AirdropStopped });
const STUBS: Readonly<Record<string, string>> = {
  "./airdrop-chain.ts": "export const airdropChain = () => globalThis.air.chain; export const estimateAirdropGas = async () => ({ atoms: 1n, budget: 1n, key: '' });",
  "#web/components/social/SignInGate.tsx": "const viewer = { signedIn: true, sessionPending: false, getAccessToken: async () => 'token' }; export const useSocialViewer = () => viewer; export const useOpenSignIn = () => () => {}; export const useCaptureViewerScope = () => () => () => globalThis.air.sameViewer;",
  "#web/components/social/use-active-wallet.ts": `const wallets = {}; const query = { queryKey: ["wallet"] }; export const useActiveWallet = () => { const [, again] = globalThis.air.useReducer((n) => n + 1, 0); globalThis.air.switched = again; return { wallet: globalThis.air.sender ? wallets[globalThis.air.sender] ??= { address: globalThis.air.sender, signer: "wallet" } : null, isError: false, isPending: false, refetch: async () => {} }; }; export const useActiveWalletQuery = () => query;`,
  "#web/components/social/commit/commit-signers.ts": `export const blastWalletSigner = () => ({ address: "${SENDER}" });`,
  "#web/components/social/sponsored-transaction.ts": "export const createMainnetClient = () => ({}); export const signExactly = async () => globalThis.air.signs ? { status: 'signed', signature: 'signature' } : { status: 'refused', reason: 'rejected' };",
  "#web/components/social/coins/use-wallet-coin-balance.ts": "const balance = { status: 'ready', atoms: 1000n }; export const useWalletCoinBalance = () => balance; export const refreshWalletCoinBalance = async () => {};",
  "#web/lib/airdrop/coin-holders.ts": "export const ALL_HOLDERS_MAX = 5000; export const readCoinHolders = async (coinType) => ({ coinType, largest: Array(60).fill(''), services: [], total: 60, launchId: null }); export const holderWallets = (...asked) => globalThis.air.holders(...asked);",
  "../_tools/WalletCoinPicker.tsx": "export function WalletCoinPicker({ open, onChoose, onClose }) { if (open) queueMicrotask(() => { onChoose(globalThis.air.coin); onClose(); }); return null; }",
  "./HolderCoinPicker.tsx": "export function HolderCoinPicker({ open, onChoose, onClose }) { if (open) queueMicrotask(() => { onChoose({ ...globalThis.air.coin, holders: 61 }); onClose(); }); return null; }",
};
const hooks = registerHooks({ resolve: (specifier, context, next) => (STUBS[specifier] ? { shortCircuit: true, url: stub(STUBS[specifier]) } : next(specifier, context)) });
const { AirdropTool } = await import("./AirdropTool.tsx");
hooks.deregister();
const { act, useReducer } = await import("react");
Object.assign(air, { useReducer });
const { createRoot } = await import("react-dom/client");
const { QueryClient } = await import("@tanstack/react-query");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { ToastRoute } = await import("#web/components/blast-ui/Toasts.tsx");
const { newRun } = await import("#web/components/airdrop/airdrop-run.ts");
const { readSavedRun, saveRun } = await import("#web/components/airdrop/airdrop-storage.ts");

const keep = (count: number, change: Partial<AirdropRun> = {}, wallets = [wallet(8), wallet(9)]): AirdropRun => {
  const run = { ...newRun({ sender: SENDER, coinType: PIP, symbol: "PIP", unit: "atoms", decimals: 0, recipients: wallets.map((address) => ({ address, atoms: 5n })), batchSize: count }), ...change };
  assert.ok(saveRun(run));
  return run;
};

async function open(t: TestContext) {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["wallet"], { address: SENDER });
  const render = () => act(() => root.render(<QueryProvider client={client}><ToastRoute show={(...toast) => void air.toasts.push(toast)}><AirdropTool concurrency={1} /></ToastRoute></QueryProvider>));
  await render();
  t.after(async () => {
    await act(() => root.unmount());
    client.clear();
    container.remove();
    window.localStorage.clear();
    Object.assign(air, { signs: true, sameViewer: true, sender: SENDER, paid: [], toasts: [], server: () => ({ status: "go" }), asks: [] });
  });
  const type = (selector: string, value: string) => act(async () => {
    const field = container.querySelector<HTMLInputElement>(selector)!;
    field.focus();
    setInputValue(field, value);
    field.dispatchEvent(testEvent("input"));
  });
  const button = (name: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === name)!;
  return {
    container,
    render,
    button,
    type,
    press: (name: string) => act(async () => button(name).click()),
    shown: () => [...container.querySelectorAll<HTMLInputElement>('input[aria-label^="Wallet address"]')].map((field) => field.value),
    async draft(address: string) {
      await act(async () => container.querySelector<HTMLElement>("#airdrop-coin")!.click());
      await type("#airdrop-amount", "5");
      await type('input[aria-label="Wallet address 1"]', address);
    },
    /** A list pasted anywhere on the page. */
    paste: (text: string) => act(async () => void document.body.dispatchEvent(testEvent("paste", { clipboardData: { getData: () => text } }))),
    /** Chooses a file; its text arrives when the returned function runs. */
    async upload(text: string) {
      const read = Promise.withResolvers<string>();
      const field = container.querySelector<HTMLInputElement>('input[type="file"]')!;
      Object.defineProperty(field, "files", { configurable: true, value: [{ text: () => read.promise }] });
      await act(async () => field.dispatchEvent(testEvent("change")));
      return () => act(async () => { read.resolve(text); await read.promise; });
    },
  };
}

test("a file that loads after Send never stands in for the wallets being paid: it waits as the next list", async (t) => {
  const page = await open(t);
  await page.draft(wallet(1));
  const finishLoading = await page.upload(`${wallet(2)},7\n${wallet(3)},7`);
  air.signs = false;
  await page.press("Send airdrop");
  await waitFor(() => page.button("Resume"), "the airdrop declined in the wallet");
  await finishLoading();
  assert.deepEqual(page.shown(), [wallet(1)], "Resume pays this wallet");
  assert.match(page.container.textContent, /5\u00a0atoms/, "the total");
  assert.match(page.container.textContent, /Amount · atoms/, "each wallet");
  const amount = page.container.querySelector<HTMLInputElement>("#airdrop-amount")!;
  await act(async () => amount.dispatchEvent(testEvent("paste", { clipboardData: { getData: () => "9,5" } })));
  air.signs = true;
  await page.press("Resume");
  await waitFor(() => page.button("Send another"), "the airdrop paid");
  assert.deepEqual(air.paid.map((inputs) => inputs.includes(wallet(1))), [true]);
  assert.deepEqual(air.toasts.map(([title, options]) => [title, options?.sub]), [["Airdrop sent to 1 wallet", "5 atoms"]]);
  assert.deepEqual(page.shown(), [wallet(1)], "the result stands beside the wallet it paid");
  assert.match(page.container.textContent, /Your next list is ready/);
  await page.press("Send another");
  assert.deepEqual(page.shown(), [wallet(2), wallet(3)]);
  assert.equal(page.container.querySelector<HTMLInputElement>("#airdrop-amount")!.value, "7", "a paste into the locked amount changed the next list");
  assert.ok(page.button("Send airdrop"));
});

test("an airdrop paid after another account signed in clears its list, so it is not paid twice, and tells that account nothing", async (t) => {
  const page = await open(t);
  await page.draft(wallet(1));
  air.sameViewer = false;
  await page.press("Send airdrop");
  await waitFor(() => air.paid.length === 1 && page.shown().join() === "", "the paid list gone from the form");
  assert.deepEqual(air.toasts, []);
});

test("a file that finishes loading after the airdrop is paid cannot bring the paid wallets back", async (t) => {
  const page = await open(t);
  await page.draft(wallet(1));
  const finishLoading = await page.upload(`${wallet(2)},7`);
  await page.press("Send airdrop");
  await waitFor(() => page.button("Send another"), "the airdrop paid");
  await finishLoading();
  assert.deepEqual(page.shown(), [wallet(2)]);
  assert.ok(page.button("Undo") === undefined, "Undo would offer the paid wallets");
});

test("a short address is read in full before it is sent, also where a press leaves the focus in its field", async (t) => {
  const page = await open(t);
  const framework = `0x${"2".padStart(64, "0")}`;
  const field = page.container.querySelector<HTMLInputElement>('input[aria-label="Wallet address 1"]')!;
  await act(async () => field.focus());
  await page.draft("0x2");
  assert.doesNotMatch(page.container.textContent!, /Not a wallet/, "nothing moves while it is typed");
  await page.press("Check 1 address");
  assert.deepEqual([page.shown(), air.paid], [[framework], []]);
  assert.match(page.container.textContent!, /Not a wallet\. Coins sent here can’t come back\./);
  await page.press("Send airdrop");
  await waitFor(() => page.button("Send another"), "the airdrop paid");
  assert.deepEqual(air.paid.map((inputs) => inputs.includes(framework)), [true]);
});

test("one short address in a long pasted list is opened and read before anyone is paid, and 0x0 is no wallet", async (t) => {
  const page = await open(t);
  const system = `0x${"7a3f".padStart(64, "0")}`;
  await page.draft(wallet(1));
  const list = Array.from({ length: 60 }, (_, at) => wallet(at + 2));
  list[2] = "0x0";
  list[55] = "0x7a3f";
  await page.paste(list.join("\n"));
  await page.press("Fix 1 row");
  assert.deepEqual(page.shown(), ["0x0"]);
  assert.match(page.container.textContent!, /Not a wallet/);
  await page.type('input[aria-label="Wallet address 4"]', wallet(99));
  await page.press("Check 1 address");
  assert.deepEqual([page.shown(), air.paid], [[system], []], "from its place on the second page");
  assert.match(page.container.textContent!, /Not a wallet\. Coins sent here can’t come back\./);
  await page.press("Send airdrop");
  await waitFor(() => page.button("Send another"), "the airdrop paid");
  assert.deepEqual(air.paid.map((inputs) => [system, wallet(1), wallet(99)].filter((to) => inputs.includes(to)).length), [3]);
});

test("on the phone, where a field shows only its two ends, the caution shows the address in full", async (t) => {
  const desktop = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...desktop(query), matches: query.includes("max-width: 760px") }));
  const page = await open(t);
  await page.draft("0x2");
  await page.press("Check 1 address");
  assert.deepEqual(page.shown(), ["0x0000…000002"]);
  assert.ok(page.container.textContent!.includes(`0x${"2".padStart(64, "0")}`));
});

test("wallets pasted during the countdown before Send are the next list, without the ones just paid", async (t) => {
  const waiting: DelayedTransaction[] = [];
  t.after(installTransactionDelay(true, (request) => void (request && waiting.push(request)), () => assert.fail("the delay is on"), new AbortController().signal));
  const page = await open(t);
  await page.draft(wallet(1));
  await page.press("Send airdrop");
  const [countdown] = waiting;
  await page.paste(`${wallet(2)},7\n${wallet(3)},7`);
  assert.deepEqual(page.shown(), [wallet(1), wallet(2), wallet(3)]);
  await act(async () => countdown!.proceed());
  await waitFor(() => page.button("Send another"), "the airdrop paid");
  assert.deepEqual(air.paid.map((inputs) => [1, 2, 3].filter((n) => inputs.includes(wallet(n)))), [[1]]);
  await page.press("Send another");
  assert.deepEqual(page.shown(), [wallet(2), wallet(3)]);
});

test("a stale tab neither forgets nor resumes an airdrop another tab went on with", async (t) => {
  const run = keep(1);
  const page = await open(t);
  const sent = keep(1, { id: run.id, batches: [{ bytes: "AA==", signature: "s", digest: "d", lastEpoch: "901" }, {}] });
  await page.press("Start over");
  assert.match(page.container.querySelector('[role="alert"]')!.textContent, /changed in another tab/);
  assert.deepEqual(readSavedRun(SENDER)?.batches, sent.batches, "the payment still being confirmed stays on record");
  window.localStorage.clear();
  await page.press("Resume");
  await waitFor(() => page.button("Resume"), "Resume refused");
  assert.deepEqual(air.paid, [], "cleared in another tab, it may have been paid there");
});

test("an airdrop another tab finished shows as sent here, whatever this tab saw before", async (t) => {
  const run = keep(2);
  const page = await open(t);
  air.signs = false;
  await page.press("Resume");
  await waitFor(() => page.container.querySelector('[role="alert"]'), "the airdrop declined in the wallet");
  keep(2, { id: run.id, batches: [{ digest: "d", outcome: "success" }] });
  await page.press("Resume");
  await waitFor(() => page.button("Send another"), "the airdrop paid in the other tab");
  assert.match(page.container.textContent, /Sent to 2 wallets/);
  assert.deepEqual(air.paid, []);
});

test("a kept airdrop shows its own wallets, and leaves the draft behind it alone", async (t) => {
  const kept = [11, 12, 13, 14, 15, 16, 17, 18].map(wallet);
  keep(8, {}, kept);
  const page = await open(t);
  assert.deepEqual(page.shown(), kept);
  const finishLoading = await page.upload(`${wallet(2)},7\n${wallet(3)},7`);
  await finishLoading();
  assert.deepEqual(page.shown(), kept);
  await page.type('input[aria-label="Find a wallet"]', wallet(18));
  assert.deepEqual(page.shown(), [wallet(18)]);
  await page.press("Resume");
  await waitFor(() => page.button("Send another"), "the kept airdrop paid");
  await page.press("Send another");
  assert.deepEqual(page.shown(), [wallet(2), wallet(3)], "the search ended with its field");
});

/** Another browser of the same wallet: it keeps nothing of the airdrop, so only the server knows. */
test("a second browser cannot start an airdrop while the first one hangs, and is asked once it stopped part-way", async (t) => {
  const page = await open(t);
  const other = { run_id: crypto.randomUUID(), sent: 1, unsure: 0, batches: 2 };
  await page.draft(wallet(1));
  air.server = () => ({ status: "waiting", ...other });
  await page.press("Send airdrop");
  await waitFor(() => /isn't confirmed yet/.test(page.container.textContent!), "why nothing was sent");
  assert.deepEqual(air.paid, [], "a second airdrop went out beside the first");
  assert.ok(page.button("Send airdrop"), "the list is still a draft");
  assert.equal(readSavedRun(SENDER), null);

  air.server = (ask) => (ask.replaces?.run_id === other.run_id ? { status: "go" } : { status: "paid_before", ...other });
  await page.press("Send airdrop");
  await waitFor(() => page.button("Send anyway"), "the question");
  assert.match(page.container.textContent!, /has paid at least 1 of 2 batches/);
  assert.deepEqual(air.paid, []);
  await page.press("Send anyway");
  await waitFor(() => page.button("Send another"), "the airdrop paid");
  assert.equal(air.paid.length, 1);
  assert.deepEqual(air.asks.slice(-2).map(({ replaces, send }) => [replaces, send?.batch]), [[{ run_id: other.run_id, sent: 1 }, undefined], [{ run_id: other.run_id, sent: 1 }, 0]]);
});

test("an airdrop sends nothing while the server cannot be asked", async (t) => {
  const page = await open(t);
  await page.draft(wallet(1));
  air.server = () => { throw new Error("offline"); };
  await page.press("Send airdrop");
  await waitFor(() => /Couldn't check/.test(page.container.textContent!), "why nothing was sent");
  assert.deepEqual(air.paid, []);
});

test("an airdrop a newer one took over can be cleared, also with a batch that has no answer", async (t) => {
  keep(1, { batches: [{ bytes: "AA==", signature: "s", digest: "d", lastEpoch: "901" }, {}] });
  const page = await open(t);
  assert.equal(page.button("Start over"), undefined, "its batch may still land");
  air.server = ({ run_id }) => ({ status: "replaced", run_id, sent: 1, unsure: 0, batches: 2 });
  await page.press("Resume");
  await waitFor(() => page.button("Start over"), "the way on");
  assert.match(page.container.textContent!, /At least 1 of its 2 batches paid\. Check your wallet's activity/);
  await page.press("Start over");
  await waitFor(() => readSavedRun(SENDER) === null, "the airdrop cleared");
  assert.deepEqual(air.paid, []);
});

test("an answer about one wallet's airdrop never shows beside another wallet", async (t) => {
  keep(1, { batches: [{ bytes: "AA==", signature: "s", digest: "d", lastEpoch: "901" }, {}] });
  const page = await open(t);
  const answer = Promise.withResolvers<object>();
  air.server = () => answer.promise;
  await page.press("Resume");
  await waitFor(() => air.asks.length === 1, "the server asked");
  air.sender = wallet(7);
  await act(async () => air.switched!());
  await act(async () => { answer.resolve({ status: "replaced", run_id: air.asks[0]!.run_id, sent: 1, unsure: 0, batches: 2 }); await answer.promise; });
  await waitFor(() => page.button("Select a coin"), "the other wallet's own, empty form");
  assert.doesNotMatch(page.container.textContent!, /newer airdrop/);
  assert.ok(readSavedRun(SENDER), "the first wallet's airdrop is kept");
});

test("a payment refused after a switch of wallets says nothing beside the other wallet", async (t) => {
  keep(1, { batches: [{}, {}] });
  const page = await open(t);
  const answer = Promise.withResolvers<object>();
  air.server = () => answer.promise;
  air.signs = false;
  await page.press("Resume");
  await waitFor(() => air.asks.length === 1, "the server asked");
  const before = page.container.querySelectorAll('[role="alert"]').length;
  air.sender = wallet(7);
  await act(async () => air.switched!());
  await act(async () => { answer.resolve({ status: "go" }); await answer.promise; });
  await waitFor(() => page.button("Select a coin"), "the other wallet's own, empty form");
  assert.equal(page.container.querySelectorAll('[role="alert"]').length, before);
  assert.doesNotMatch(page.container.textContent!, /cancel|declin|refus|not sent|stopped/i);
  assert.deepEqual(air.paid, []);
});

test("a browser that saw its last airdrop paid is not asked about it", async (t) => {
  const paid = keep(1, { batches: [{ digest: "d", outcome: "success" }, { digest: "e", outcome: "success" }] });
  const page = await open(t);
  if (page.button("Send another")) await page.press("Send another");
  await page.draft(wallet(1));
  await page.press("Send airdrop");
  await waitFor(() => air.paid.length === 1, "the next airdrop paid");
  assert.deepEqual(air.asks.map(({ replaces }) => replaces), [{ run_id: paid.id, sent: 2 }, { run_id: paid.id, sent: 2 }]);
});

/** The count of a coin's holders, once its coin is chosen. */
async function chooseHolders(page: Awaited<ReturnType<typeof open>>) {
  await act(async () => page.button("Fill from a coin’s holders").click());
  const count = (name: string) => [...page.container.querySelectorAll<HTMLElement>('[aria-label="How many holders"] [role="radio"]')].find((item) => item.textContent === name)!;
  await waitFor(() => page.container.textContent!.includes("60 holders"), "the coin's holders");
  return count;
}

test("a coin's holders replace the list, keep the amount each, and Undo brings the old list back", async (t) => {
  const page = await open(t);
  await page.draft(wallet(1));
  const count = await chooseHolders(page);
  assert.equal(count("Top 100").getAttribute("aria-disabled"), "true", "60 hold it");
  const asked = t.mock.method(air, "holders", async () => [wallet(2), wallet(3)]);
  await act(async () => count("Top 50").click());
  await waitFor(() => page.shown().length === 2, "the holders");
  assert.deepEqual(page.shown(), [wallet(2), wallet(3)]);
  assert.deepEqual((asked.mock.calls[0]!.arguments as unknown[]).slice(1, 3), ["50", SENDER]);
  assert.equal(page.container.querySelector<HTMLInputElement>("#airdrop-amount")!.value, "5");
  assert.equal(count("Top 50").getAttribute("aria-checked"), "true");
  await page.press("Undo");
  assert.deepEqual(page.shown(), [wallet(1)]);
  assert.equal(count("Top 50").getAttribute("aria-checked"), "false", "the list is not theirs now");
});

test("a coin held only by pools and services fills nothing and says so, without a retry", async (t) => {
  const page = await open(t);
  await page.draft(wallet(1));
  const count = await chooseHolders(page);
  await act(async () => count("Top 50").click());
  await waitFor(() => page.container.textContent!.includes("No wallets to fill."), "the reason");
  assert.deepEqual(page.shown(), [wallet(1)]);
  assert.equal(page.button("Retry"), undefined);
});

test("a long list can be added to, cleared and restored from above it", async (t) => {
  const page = await open(t);
  await page.paste(Array.from({ length: 60 }, (_, at) => wallet(at + 1)).join("\n"));
  const above = (name: string) => {
    const button = page.button(name);
    assert.ok(button.compareDocumentPosition(page.container.querySelector('[aria-label="Wallets"]')!) & 4, `${name} stands above the list`);
    return button;
  };
  await act(async () => page.container.querySelector<HTMLElement>('[aria-label="Remove wallet 1"]')!.click());
  await act(async () => above("Undo").click());
  assert.equal(page.shown()[0], wallet(1));
  await act(async () => above("Add wallet").click());
  assert.equal(document.activeElement?.getAttribute("aria-label"), "Wallet address 61", "on the last page, ready to type in");
  await act(async () => above("Clear all").click());
  assert.deepEqual(page.shown(), [""]);
  await page.press("Undo");
  assert.equal(page.shown().length, 11, "all 61 rows are back, on the page they were left at");
});

test("a list made for one wallet waits for a new fill when another sends, so no holder is missed", async (t) => {
  const page = await open(t);
  await page.draft(wallet(1));
  const count = await chooseHolders(page);
  const [first, second] = [SENDER, `0x${"6".repeat(64)}`];
  const holders = [first, second, wallet(3)];
  t.mock.method(air, "holders", (async (...asked: unknown[]) => holders.filter((address) => address !== asked[2])) as typeof air.holders);
  const switchTo = async (sender: string | null) => { air.sender = sender; await act(async () => air.switched!()); };
  await switchTo(null);
  await act(async () => count("Top 50").click());
  await waitFor(() => page.shown().length === 3, "the holders, filled signed out");
  await switchTo(first);
  assert.deepEqual(page.shown(), [second, wallet(3)]);
  assert.ok(page.button("Send airdrop"));
  await switchTo(second);
  await page.press("Choose how many holders");
  assert.equal(air.paid.length, 0);
  await act(async () => count("Top 50").click());
  await waitFor(() => page.shown().join() === [first, wallet(3)].join(), "the list for the wallet that sends now");
  assert.ok(page.button("Send airdrop"));
});

test("a holder's address with a space, a capital or its zeros left out is still that holder", async (t) => {
  for (const typed of [`${wallet(2)} `, wallet(2).toUpperCase().replace("0X", "0x")]) {
    const page = await open(t);
    await fillThenChooseAnother(t, page);
    await act(async () => page.container.querySelector<HTMLElement>('[aria-label="Remove wallet 2"]')!.click());
    await page.type('input[aria-label="Wallet address 1"]', typed);
    assert.ok(page.button("Choose how many holders"), JSON.stringify(typed));
    t.mock.restoreAll();
  }
});

test("of a file and a fill, the one asked for last fills the list, whichever arrives last", async (t) => {
  const page = await open(t);
  await page.draft(wallet(1));
  const count = await chooseHolders(page);
  const holders = t.mock.method(air, "holders", async () => [wallet(2), wallet(3)]);
  const slowFile = await page.upload(wallet(7));
  await act(async () => count("Top 50").click());
  await waitFor(() => page.shown().length === 2, "the holders");
  await slowFile();
  assert.deepEqual(page.shown(), [wallet(2), wallet(3)]);
  const read = Promise.withResolvers<string[]>();
  holders.mock.mockImplementation(() => read.promise);
  await act(async () => count("Top 50").click());
  const file = await page.upload(wallet(8));
  await act(async () => { read.resolve([wallet(4)]); await read.promise; });
  assert.deepEqual(page.shown(), [wallet(2), wallet(3)]);
  await file();
  assert.deepEqual(page.shown(), [wallet(8)]);
  assert.ok(page.button("Send airdrop"));
});

test("choosing an amount per wallet ends a fill still on its way", async (t) => {
  const page = await open(t);
  await page.draft(wallet(1));
  const count = await chooseHolders(page);
  const read = Promise.withResolvers<string[]>();
  t.mock.method(air, "holders", () => read.promise);
  await act(async () => count("Top 50").click());
  const perWallet = [...page.container.querySelectorAll<HTMLElement>('[aria-label="Amounts"] [role="radio"]')].find((item) => item.textContent === "Amount per wallet")!;
  await act(async () => perWallet.click());
  await act(async () => { read.resolve([wallet(2)]); await read.promise; });
  assert.deepEqual([page.shown(), perWallet.getAttribute("aria-checked")], [[wallet(1)], "true"]);
});

test("holders that arrive after the list was changed by hand leave it alone", async (t) => {
  const page = await open(t);
  await page.draft(wallet(1));
  const count = await chooseHolders(page);
  const read = Promise.withResolvers<string[]>();
  t.mock.method(air, "holders", () => read.promise);
  await act(async () => count("Top 50").click());
  await page.draft(wallet(4));
  await act(async () => { read.resolve([wallet(2), wallet(3)]); await read.promise; });
  assert.deepEqual(page.shown(), [wallet(4)]);
  assert.ok(!page.container.textContent!.includes("Holders couldn’t load"));
});

/** A list of coin A's holders, then coin B chosen in its place. */
async function fillThenChooseAnother(t: TestContext, page: Awaited<ReturnType<typeof open>>) {
  await page.draft(wallet(1));
  const count = await chooseHolders(page);
  const holders = t.mock.method(air, "holders", async () => [wallet(2), wallet(3)]);
  await act(async () => count("Top 50").click());
  await waitFor(() => page.shown().length === 2, "coin A's holders");
  const another = { ...air.coin, key: "ape", coinType: `0x${"8".repeat(64)}::ape::APE`, symbol: "APE" };
  t.mock.property(air, "coin", another);
  await act(async () => page.container.querySelector<HTMLElement>('[aria-label^="Change holders\' coin"]')!.click());
  await waitFor(() => page.container.querySelector('[aria-label="Change holders\' coin, APE"]')?.textContent?.includes("60 holders"), "coin B, read");
  return { count, holders };
}

test("the first coin's holders are never paid once another coin is chosen, while its own load or after they failed", async (t) => {
  const page = await open(t);
  const { count, holders } = await fillThenChooseAnother(t, page);
  await page.press("Choose how many holders");
  assert.equal(air.paid.length, 0);
  const read = Promise.withResolvers<string[]>();
  holders.mock.mockImplementation(() => read.promise);
  await act(async () => count("Top 50").click());
  assert.equal(page.button("Send airdrop").getAttribute("aria-disabled"), "true");
  await page.press("Send airdrop");
  await act(async () => { read.reject(new Error("no answer")); await read.promise.catch(() => {}); });
  await waitFor(() => page.container.textContent!.includes("Holders couldn’t load. Your list has not changed."), "the failed fill");
  assert.ok(page.button("Choose how many holders"));
  assert.deepEqual([page.shown(), air.paid.length], [[wallet(2), wallet(3)], 0]);
  holders.mock.mockImplementation(async () => [wallet(6)]);
  await page.press("Retry");
  await waitFor(() => page.shown().join() === wallet(6), "coin B's holders");
  await page.press("Send airdrop");
  await waitFor(() => page.button("Send another"), "the airdrop paid");
  assert.deepEqual(air.paid.map((inputs) => [2, 3, 6].filter((n) => inputs.includes(wallet(n)))), [[6]]);
});

test("one of the first coin's holders left in the list by hand still holds Send, and a cleared list lets it go", async (t) => {
  const page = await open(t);
  await fillThenChooseAnother(t, page);
  await act(async () => page.container.querySelector<HTMLElement>('[aria-label="Remove wallet 1"]')!.click());
  assert.ok(page.button("Choose how many holders"));
  await page.press("Clear all");
  await page.type('input[aria-label="Wallet address 1"]', wallet(7));
  assert.ok(page.button("Send airdrop"));
});

test("Undo of the second coin's fill brings the first coin's holders back, and they are not paid under its name", async (t) => {
  const page = await open(t);
  const { count, holders } = await fillThenChooseAnother(t, page);
  // Wallet 3 holds both coins.
  holders.mock.mockImplementation(async () => [wallet(3), wallet(6)]);
  await act(async () => count("Top 50").click());
  await waitFor(() => page.shown().includes(wallet(6)), "coin B's holders");
  assert.ok(page.button("Send airdrop"));
  await page.press("Undo");
  assert.deepEqual(page.shown(), [wallet(2), wallet(3)]);
  await page.press("Choose how many holders");
  assert.equal(air.paid.length, 0);
  await page.paste(`${wallet(3)}\n${wallet(9)}`);
  assert.ok(page.button("Choose how many holders"), "a paste adds to them");
  await (await page.upload(`${wallet(3)}\n${wallet(9)}`))();
  assert.ok(page.button("Send airdrop"), "a list of one's own is free, whoever is on it");
});

test("the wallet that signs in after a fill leaves the list, once", async (t) => {
  const page = await open(t);
  await page.draft(wallet(1));
  const count = await chooseHolders(page);
  t.mock.method(air, "holders", async () => [wallet(2), SENDER, wallet(3)]);
  air.sender = null;
  await act(async () => air.switched?.());
  await act(async () => count("Top 50").click());
  await waitFor(() => page.shown().length === 3, "the holders, filled signed out");
  air.sender = SENDER;
  await act(async () => air.switched?.());
  assert.deepEqual(page.shown(), [wallet(2), wallet(3)]);
  await page.press("Undo");
  assert.equal(page.shown().length, 3, "Undo means it");
});

test("a fill cleared before sign-in and brought back after it leaves the wallet out too", async (t) => {
  const page = await open(t);
  const count = await chooseHolders(page);
  t.mock.method(air, "holders", async () => [wallet(2), SENDER, wallet(3)]);
  air.sender = null;
  await act(async () => air.switched!());
  await act(async () => count("Top 50").click());
  await waitFor(() => page.shown().length === 3, "the holders, filled signed out");
  await page.press("Clear all");
  air.sender = SENDER;
  await act(async () => air.switched!());
  await page.press("Undo");
  assert.deepEqual(page.shown(), [wallet(2), wallet(3)]);
});
