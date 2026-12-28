import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { TransactionError } from "@mysten/sui/client";
import { normalizeSuiAddress } from "@mysten/sui/utils";

import { wordsOf } from "../../../../test/fixtures/generated-picture.ts";
import { batchWorld, RAN_WELL, stoppedAt } from "../../../../test/fixtures/social/trade/batch-fixtures.ts";
import { fixtureCoinType } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";
import { installTestDom, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { toast } = await import("sonner");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { resumeSentTrades } = await import("./resume-sent.ts");
const { keepLateSwap, useLateSwap } = await import("./late-swaps.ts");
const { anySentTrade, clearSentTrade, saveSentTrade } = await import("./sent-trades.ts");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { adoptSentTrades } = await import("./sent-trades.ts");
const { takeOwnTrade } = await import("../app-home/own-trades.ts");
const { anyUnsoughtTrade, dropOpenTrade, keepOpenTrade, leaveOpenTrade, leftOpen, lookForOpenTrades } = await import("#web/components/launchpad/trade/open-trade.ts");

const words = () => [...document.querySelectorAll("[data-sonner-toast]")].map((toast) => wordsOf(toast).replace(/\s+/g, " ")).join(" / ");

test("trades sent before a reload say how they ended, each on its own coin, and once, also with the page of one open", async (t) => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<ToastProvider>{null}</ToastProvider>));
  t.after(async () => act(async () => root.unmount()));
  const wallet = normalizeSuiAddress("0xf1");
  const place = { launchId: normalizeSuiAddress("0x1a"), address: wallet };
  const [landed, stopped] = ["A".repeat(43), "B".repeat(43)];
  const coin = (side: "buy" | "sell", symbol: string) => ({ side, coin: fixtureCoinType(symbol), symbol, amount: side === "buy" ? "1 SUI" : "25%" });
  window.localStorage.setItem(`blast:sent-trades:${wallet}`, JSON.stringify([
    { digest: landed, sentAt: Date.now(), coins: [{ ...coin("buy", "MOON"), launchId: place.launchId }, coin("sell", "NOVA")], objects: [] },
    { digest: stopped, sentAt: Date.now(), coins: [coin("buy", "KITE")], objects: [] },
  ]));
  // The coin's page looks for it too, and may be the first to know.
  keepOpenTrade(place, { digest: landed, side: "buy", sponsored: true, tapped: true }, Date.now() - 60_000);
  leaveOpenTrade(landed);
  const toldByPage: string[] = [];
  lookForOpenTrades(place, async () => "confirmed", () => true, (_trade, end) => void toldByPage.push(end));
  await waitFor(() => leftOpen(place).length === 0, "the page's own look");
  const world = batchWorld(wallet);
  world.outcome = (digest) => digest === landed ? RAN_WELL : stoppedAt(0);
  const kit = { batch: async () => world.deps };
  await act(async () => { await Promise.all([resumeSentTrades(kit), resumeSentTrades(kit)]); });
  await waitFor(() => /Bought MOON for 1 SUI/.test(words()) && /Sold NOVA/.test(words()) && /KITE not bought\. It failed on Sui/.test(words()), "every coin's end");
  assert.deepEqual([world.moved, world.requests, world.signed], [2, [], []], "nothing is built or signed again");
  assert.equal(window.localStorage.getItem(`blast:sent-trades:${wallet}`), null);
  assert.deepEqual([adoptSentTrades(wallet), toldByPage], [[], []]);
});

test("a trade Sui no longer knows after its last moment is let go: its coin says once that nobody can say", async (t) => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<ToastProvider>{null}</ToastProvider>));
  t.after(async () => act(async () => root.unmount()));
  const wallet = normalizeSuiAddress("0xf2");
  const place = { launchId: normalizeSuiAddress("0x1b"), address: wallet };
  const [digest, sentAt] = ["D".repeat(43), Date.now() - 16 * 60_000];
  window.localStorage.setItem(`blast:sent-trades:${wallet}`, JSON.stringify([
    { digest, sentAt, sponsored: true, coins: [{ side: "buy", coin: fixtureCoinType("LOST"), symbol: "LOST", amount: "1 SUI", launchId: place.launchId }], objects: [] },
  ]));
  keepOpenTrade(place, { digest, side: "buy", sponsored: true, tapped: true }, sentAt);
  const world = batchWorld(wallet);
  world.outcome = () => null;
  void resumeSentTrades({ batch: async () => world.deps });
  await waitFor(() => /LOST: Couldn’t check the trade\. See your activity before trying again\./.test(words()) && !/Buying LOST/.test(words()), "the coin's end");
  assert.doesNotMatch(words(), /LOST not bought|Bought LOST/);
  assert.deepEqual(Object.keys(window.localStorage).filter((key) => /sent-trades|open-trade/.test(key)), [], "a reload finds nothing to look for");
});

test("after a reload the forms warn of a swap until Sui says how it ended, and no coin speaks for it", async (t) => {
  const wallet = normalizeSuiAddress("0xf6");
  function Said() {
    return useLateSwap(wallet);
  }
  const host = document.body.appendChild(document.createElement("div"));
  const [root, client] = [createRoot(host), createTestQueryClient()];
  await act(async () => root.render(withQueryClient(client, <Said />)));
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  window.localStorage.setItem(`blast:sent-trades:${wallet}`, JSON.stringify([
    { digest: "K".repeat(43), sentAt: Date.now(), sponsored: true, swap: true, objects: [], coins: [{ side: "sell", coin: fixtureCoinType("TWELVE"), symbol: "TWELVE", amount: "" }] },
  ]));
  const world = batchWorld(wallet);
  world.outcome = () => null;
  await act(async () => { await resumeSentTrades({ batch: async () => world.deps }); });
  await waitFor(() => /An earlier swap may still go through/.test(host.textContent!), "the warning");
  assert.doesNotMatch(words(), /TWELVE/);
  world.outcome = () => RAN_WELL;
  await waitFor(() => host.textContent === "", "its end", 8_000);
  assert.deepEqual([world.moved, window.localStorage.getItem(`blast:sent-trades:${wallet}`)], [1, null]);
});

test("two one-tap sells that left in one transaction are no Sell all: after a reload each coin says how it ended", async (t) => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<ToastProvider>{null}</ToastProvider>));
  t.after(async () => act(async () => { toast.dismiss(); root.unmount(); }));
  const wallet = normalizeSuiAddress("0xf5");
  window.localStorage.setItem(`blast:sent-trades:${wallet}`, JSON.stringify([
    { digest: "J".repeat(43), sentAt: Date.now(), sponsored: true, objects: [], coins: ["TEN", "ELEVEN"].map((symbol) => ({ side: "sell", coin: fixtureCoinType(symbol), symbol, amount: "25%" })) },
  ]));
  const world = batchWorld(wallet);
  await act(async () => { await resumeSentTrades({ batch: async () => world.deps }); });
  await waitFor(() => /Sold TEN/.test(words()) && /Sold ELEVEN/.test(words()), "each coin's end");
  assert.doesNotMatch(words(), /2 coins/);
});

test("the coins of a Sell all have one message after a reload, however many they are, and the live tape leaves them to it", async (t) => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<ToastProvider>{null}</ToastProvider>));
  t.after(async () => act(async () => { toast.dismiss(); root.unmount(); }));
  const wallet = normalizeSuiAddress("0xf3");
  const [landed, stopped, lost] = ["E", "F", "G"].map((letter) => letter.repeat(43)) as [string, string, string];
  const sale = (digest: string, sentAt: number, symbols: readonly string[]) => ({
    digest, sentAt, sponsored: true, sellAll: true, objects: [], coins: symbols.map((symbol) => ({ side: "sell", coin: fixtureCoinType(symbol), symbol, amount: "100%" })),
  });
  window.localStorage.setItem(`blast:sent-trades:${wallet}`, JSON.stringify([
    sale(landed, Date.now(), ["ONE", "TWO", "THREE"]), sale(stopped, Date.now(), ["FOUR", "FIVE"]), sale(lost, Date.now() - 16 * 60_000, ["SIX", "SEVEN", "EIGHT", "NINE"]),
  ]));
  const world = batchWorld(wallet);
  const known = new Map([[landed, RAN_WELL], [stopped, stoppedAt(0)]]);
  world.outcome = (digest) => known.get(digest) ?? null;
  await act(async () => { await resumeSentTrades({ batch: async () => world.deps }); });
  await waitFor(() => /Sold 3 coins/.test(words()) && /The sale failed on Sui\. You still have your coins/.test(words()) && /4 coins: Couldn’t check the trade/.test(words()), "how each sale ended");
  assert.doesNotMatch(words(), /ONE|FOUR|SIX/, "no coin has a message of its own");
  assert.deepEqual(["ONE", "FOUR"].map((symbol) => takeOwnTrade(fixtureCoinType(symbol), "sell", `${symbol}:1`)), [true, false]);
});

test("another account that signs in meanwhile does not hear how a sale from before the reload ended", async (t) => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<ToastProvider>{null}</ToastProvider>));
  t.after(async () => act(async () => { toast.dismiss(); root.unmount(); }));
  const wallet = normalizeSuiAddress("0xf4");
  const coins = ["TEN", "ELEVEN"].map((symbol) => ({ side: "sell", coin: fixtureCoinType(symbol), symbol, amount: "100%" }));
  window.localStorage.setItem(`blast:sent-trades:${wallet}`, JSON.stringify([{ digest: "H".repeat(43), sentAt: Date.now(), sponsored: true, sellAll: true, objects: [], coins }]));
  const world = batchWorld(wallet);
  const { promise: suiAnswers, resolve: answer } = Promise.withResolvers<void>();
  world.look = () => suiAnswers;
  await act(async () => { await resumeSentTrades({ batch: async () => world.deps }); });
  await waitFor(() => /Selling 2 coins/.test(words()), "the sale on its way");
  world.here = false;
  answer();
  await waitFor(() => !/Selling 2 coins/.test(words()), "the message to go");
  assert.doesNotMatch(words(), /Sold/);
});

test("a wallet that cannot be read right after a reload is asked again, so the forms still warn of the swap", async (t) => {
  const wallet = normalizeSuiAddress("0xf7");
  function Said() {
    return useLateSwap(wallet);
  }
  const host = document.body.appendChild(document.createElement("div"));
  const [root, client] = [createRoot(host), createTestQueryClient()];
  await act(async () => root.render(withQueryClient(client, <Said />)));
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  window.localStorage.setItem(`blast:sent-trades:${wallet}`, JSON.stringify([
    { digest: "L".repeat(43), sentAt: Date.now(), sponsored: true, swap: true, objects: [], coins: [] },
  ]));
  const world = batchWorld(wallet);
  world.outcome = () => null;
  let asked = 0;
  const read = async () => {
    asked += 1;
    if (asked === 1) throw new Error("offline");
    return world.deps.wallet();
  };
  await act(async () => { await resumeSentTrades({ batch: async () => ({ ...world.deps, wallet: read }) }); });
  assert.equal(asked, 2);
  await waitFor(() => /An earlier swap may still go through/.test(host.textContent!), "the warning");
  world.outcome = () => RAN_WELL;
  await waitFor(() => host.textContent === "", "its end", 8_000);
});

for (const payer of ["blast", "wallet"] as const) test(`a sent swap can land for as long as ${payer === "blast" ? "Blast's" : "the wallet's own"} fee holds`, async (t) => {
  const wallet = normalizeSuiAddress(payer === "blast" ? "0xf8" : "0xf9");
  const host = document.body.appendChild(document.createElement("div"));
  const [root, client] = [createRoot(host), createTestQueryClient()];
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  function Said() {
    return useLateSwap(wallet);
  }
  await act(async () => { root.render(withQueryClient(client, <Said />)); keepLateSwap(wallet, payer === "blast"); });
  assert.match(host.textContent!, /An earlier swap may still go through/);
  const real = Date.now;
  for (const [minutes, over] of [[16, payer === "blast"], [49 * 60, true]] as const) {
    t.mock.method(Date, "now", () => real() + minutes * 60_000);
    await act(async () => window.dispatchEvent(testEvent("focus")));
    await waitFor(() => (host.textContent === "") === over, `what is said after ${minutes} minutes`, 5_000);
  }
});

test("a swap warns from the moment it is sent, before anything looks for it, and until its record goes", async (t) => {
  const wallet = normalizeSuiAddress("0xfa"), other = normalizeSuiAddress("0xfb");
  const host = document.body.appendChild(document.createElement("div"));
  const [root, client] = [createRoot(host), createTestQueryClient()];
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  function Said({ owner }: Readonly<{ owner: string }>) {
    return <p>{useLateSwap(owner)}</p>;
  }
  await act(async () => root.render(withQueryClient(client, <><Said owner={wallet} /><Said owner={other} /></>)));
  const said = () => [...host.children].map((line) => /An earlier swap may still go through/.test(line.textContent!));
  const sent = { digest: "M".repeat(43), sentAt: Date.now(), sponsored: false, coins: [], objects: [] };
  await act(async () => saveSentTrade(wallet, { ...sent, swap: true }));
  assert.deepEqual(said(), [true, false], "only its own wallet hears of it");
  // Sell all found that it can no longer land.
  await act(async () => clearSentTrade(wallet, sent));
  assert.deepEqual(said(), [false, false]);
  await act(async () => saveSentTrade(wallet, sent));
  assert.deepEqual(said(), [false, false], "a one-tap trade is no form's swap");
  await act(async () => clearSentTrade(wallet, sent));
  // No clock ends it, and another window's swap counts too.
  const old = { ...sent, swap: true, sponsored: true, sentAt: Date.now() - 40 * 60_000 };
  window.localStorage.setItem(`blast:sent-trades:${wallet}`, JSON.stringify([old]));
  await act(async () => void window.dispatchEvent(testEvent("storage")));
  assert.deepEqual(said(), [true, false]);
  await act(async () => clearSentTrade(wallet, sent));
});

/** What the forms of `wallet` say, one of them the form of the curve `own`. */
async function forms(t: TestContext, wallet: string, own?: string) {
  const host = document.body.appendChild(document.createElement("div"));
  const [root, client] = [createRoot(host), createTestQueryClient()];
  t.after(async () => { await act(async () => root.unmount()); client.clear(); window.localStorage.clear(); });
  function Said({ launchId }: Readonly<{ launchId?: string }>) {
    return <p>{useLateSwap(wallet, launchId)}</p>;
  }
  await act(async () => root.render(withQueryClient(client, <><Said /><Said launchId={own} /></>)));
  return () => [...host.children].map((line) => /An earlier swap may still go through/.test(line.textContent!));
}

test("a swap on a curve warns every other form until its end is known, whatever the clock says", async (t) => {
  const place = { launchId: "launch-1", address: normalizeSuiAddress("0xfc") }, digest = "N".repeat(43);
  const said = await forms(t, place.address, place.launchId);
  await act(async () => keepOpenTrade(place, { digest, side: "buy", sponsored: true }, Date.now() - 20 * 60_000));
  assert.deepEqual(said(), [true, false], "its own form is still on it, and speaks for it");
  await act(async () => leaveOpenTrade(digest));
  assert.deepEqual(said(), [true, true]);
  await act(async () => void dropOpenTrade(place, digest));
  assert.deepEqual(said(), [false, false]);
});

test("a browser that keeps nothing still warns of a swap on a curve, until it ends", async (t) => {
  const place = { launchId: "launch-2", address: normalizeSuiAddress("0xfd") }, digest = "P".repeat(43);
  const said = await forms(t, place.address);
  t.mock.method(Object.getPrototypeOf(window.localStorage), "setItem", () => { throw new Error("full"); });
  await act(async () => keepOpenTrade(place, { digest, side: "sell", sponsored: true }));
  assert.deepEqual(said(), [true, true]);
  await act(async () => void dropOpenTrade(place, digest));
  assert.deepEqual(said(), [false, false]);
});

test("the shell finds out from any page how a swap on a curve ended, also one another window sent", async (t) => {
  const place = { launchId: "launch-3", address: normalizeSuiAddress("0xfe") }, digest = "Q".repeat(43);
  const said = await forms(t, place.address);
  const world = batchWorld(place.address);
  world.outcome = () => null;
  const told: string[] = [];
  const resume = () => resumeSentTrades({ batch: async () => world.deps }, () => true, true, ({ side }, end) => void told.push(`${side} ${end}`));
  await act(async () => keepOpenTrade(place, { digest, side: "buy", sponsored: true }, Date.now() - 60_000));
  assert.equal(anyUnsoughtTrade(), false, "its form is on it");
  await act(async () => leaveOpenTrade(digest));
  assert.equal(anyUnsoughtTrade(), true);
  await act(resume);
  assert.equal(anyUnsoughtTrade(), false, "one look is enough");
  const swap = { digest: "R".repeat(43), sentAt: Date.now(), sponsored: true, swap: true, coins: [], objects: [] };
  window.localStorage.setItem(`blast:sent-trades:${place.address}`, JSON.stringify([swap, { ...swap, digest: "S".repeat(43), swap: undefined }]));
  assert.equal(anySentTrade(true), true);
  await act(resume);
  assert.deepEqual([anySentTrade(true), anySentTrade()], [false, true], "that window shows its own one-tap trades");
  assert.deepEqual(said(), [true, true]);
  world.outcome = () => RAN_WELL;
  await waitFor(() => said().every((warns) => !warns), "both ends", 8_000);
  assert.deepEqual(told, ["buy confirmed"]);
});

test("a swap that Sui does not know after its last moment leaves no record, so nothing warns of it", async (t) => {
  const wallet = normalizeSuiAddress("0xff");
  const said = await forms(t, wallet);
  const sent = { digest: "T".repeat(43), sentAt: Date.now(), sponsored: true, swap: true as const, coins: [], objects: [] };
  await act(async () => saveSentTrade(wallet, sent));
  const look = keepLateSwap(wallet, true, async () => { throw new TransactionError("notFound", sent.digest); }, () => clearSentTrade(wallet, sent));
  await assert.rejects(look());
  assert.deepEqual(said(), [true, true]);
  const real = Date.now;
  t.mock.method(Date, "now", () => real() + 16 * 60_000);
  await act(async () => { assert.equal(await look(), "gone"); });
  assert.deepEqual(said(), [false, false]);
});
