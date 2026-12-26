import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";
import { beforeTransaction, fromPress, installTransactionDelay, stoppable, transactionDelayEnabled, type DelayedTransaction } from "./transaction-delay.ts";

const { document, window } = installTestDom();

function install(t: TestContext, enabled: boolean | undefined) {
  const account = new AbortController();
  const shown: (DelayedTransaction | null)[] = [];
  const unavailable = t.mock.fn();
  const remove = installTransactionDelay(enabled, (request) => shown.push(request), unavailable, account.signal);
  t.after(remove);
  return { account, shown, unavailable, remove };
}

/** Presses a key on the page, or sends the repeat of one held down; `behind` lists the keys that reached the form behind the countdown. */
function keyboard(t: TestContext) {
  const behind: string[] = [];
  const hear = (event: Event) => { behind.push((event as KeyboardEvent).key); };
  document.body.addEventListener("keydown", hear);
  t.after(() => document.body.removeEventListener("keydown", hear));
  const press = (key: string, repeat = false) => document.body.dispatchEvent(new window.KeyboardEvent("keydown", { key, repeat, bubbles: true }));
  return { behind, press };
}

/** A transaction pressed now and at its countdown once `built` is called. */
function pressed(action: string) {
  const ready = Promise.withResolvers<void>();
  const sent = fromPress(async (press) => {
    await ready.promise;
    return beforeTransaction(action, undefined, press);
  });
  return { built: () => ready.resolve(), sent };
}

test("only explicit opt-in delays signing and off is synchronous", (t) => {
  assert.equal(transactionDelayEnabled({}), false);
  assert.equal(transactionDelayEnabled({ withdrawal_undo: false }), false);
  assert.equal(transactionDelayEnabled({ withdrawal_undo: true }), true);
  const { shown } = install(t, false);
  assert.equal(beforeTransaction("Swap"), true);
  assert.equal(beforeTransaction("Claim", AbortSignal.abort()), false);
  assert.deepEqual(shown, []);
});

test("unavailable account settings cannot silently bypass a saved delay", (t) => {
  const { unavailable } = install(t, undefined);
  assert.equal(beforeTransaction("Swap"), false);
  assert.equal(unavailable.mock.callCount(), 1);
});

test("only the current request can proceed and additional presses never queue", async (t) => {
  const { shown } = install(t, true);
  const first = beforeTransaction("Claim");
  assert.equal(beforeTransaction("Swap"), false);
  shown[0]!.cancel();
  assert.equal(await first, false);
  const second = beforeTransaction("Swap");
  shown[0]!.proceed();
  assert.equal(shown[2]!.action, "Swap");
  shown[2]!.proceed();
  assert.equal(await second, true);
  assert.equal(shown.at(-1), null);
});

for (const reason of ["abort", "account", "unmount", "hidden", "pagehide"] as const) {
  test(`cancel on ${reason} even if a stale timer fires`, async (t) => {
    const { shown, account, remove } = install(t, true);
    const press = new AbortController();
    const result = beforeTransaction("Bridge", press.signal);
    if (reason === "abort") press.abort();
    if (reason === "account") account.abort();
    if (reason === "unmount") remove();
    if (reason === "hidden") document.dispatchEvent(new window.Event("visibilitychange"));
    if (reason === "pagehide") window.dispatchEvent(new window.Event("pagehide"));
    shown[0]!.proceed();
    assert.equal(await result, false);
    assert.deepEqual(shown.slice(1), [null]);
  });
}

test("Escape stops the countdown before the form behind it hears the key", async (t) => {
  const { shown } = install(t, true);
  const { behind, press } = keyboard(t);

  const result = beforeTransaction("Swap");
  press("Tab");
  assert.deepEqual(shown.slice(1), [], "another key leaves the countdown running");
  press("Escape");
  shown[0]!.proceed();
  assert.equal(await result, false);
  assert.deepEqual(behind, ["Tab"]);
  press("Escape");
  assert.deepEqual(behind, ["Tab", "Escape"], "the next Escape is the form's");

  const sent = beforeTransaction("Swap");
  shown.at(-1)!.proceed();
  assert.equal(await sent, true);
  press("Escape");
  assert.deepEqual(behind, ["Tab", "Escape", "Escape"], "a trade that went out leaves Escape alone");
});

test("Escape before the countdown is drawn stops the trade that is being built, and the form behind stays open", async (t) => {
  const { shown } = install(t, true);
  const { behind, press } = keyboard(t);
  const trade = pressed("Swap");
  press("Escape");
  assert.deepEqual(behind, []);
  press("Escape");
  assert.deepEqual(behind, ["Escape"], "with nothing left to stop, Escape is the form's, also before the server has answered");
  trade.built();
  assert.equal(await trade.sent, false);
  assert.deepEqual(shown, [], "no countdown");
});

test("a trade that Escape stopped takes no second Escape on its way out: that one is the form's", async (t) => {
  install(t, true);
  const { behind, press } = keyboard(t);
  await fromPress(async (trade) => {
    press("Escape");
    stoppable(trade);
    press("Escape");
  });
  assert.deepEqual(behind, ["Escape"]);
});

test("Escape on one step's countdown ends the whole publish: no countdown for the next step, and the second Escape is the form's", async (t) => {
  const { shown } = install(t, true);
  const { behind, press } = keyboard(t);
  await fromPress(async (publish) => {
    const register = beforeTransaction("Publish", undefined, publish);
    press("Escape");
    assert.equal(await register, false);
    stoppable(publish);
    press("Escape");
    assert.equal(await beforeTransaction("Publish", undefined, publish), false);
  });
  assert.deepEqual([shown.map((request) => request?.action), behind], [["Publish", undefined], ["Escape"]]);
});

test("a press that ended with its form takes no Escape from the next window, though its request is still out", async (t) => {
  install(t, true);
  const { behind, press } = keyboard(t);
  const form = new AbortController();
  await fromPress(async () => {
    form.abort();
    press("Escape");
  }, form.signal);
  assert.deepEqual(behind, ["Escape"]);
});

test("an Escape held down stops one thing and never closes the form: only the next press is the form's", async (t) => {
  const { shown } = install(t, true);
  const { behind, press } = keyboard(t);
  const next = pressed("Buy");
  const counting = beforeTransaction("Swap");
  press("Escape");
  press("Escape", true);
  press("Escape", true);
  assert.equal(await counting, false);
  assert.deepEqual(behind, []);
  next.built();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(shown.at(-1)?.action, "Buy", "the other trade was not stopped by the repeat");
  shown.at(-1)!.proceed();
  assert.equal(await next.sent, true);
  press("Escape");
  press("Escape", true);
  assert.deepEqual(behind, ["Escape", "Escape"]);
});

test("after a trade that failed while it was built, Escape is the form's", async (t) => {
  install(t, true);
  const { behind, press } = keyboard(t);
  await assert.rejects(fromPress(async () => { throw new Error("no price"); }));
  press("Escape");
  assert.deepEqual(behind, ["Escape"]);
});

test("Escape stops the countdown on screen, not the trade that is still being built", async (t) => {
  const { shown } = install(t, true);
  const { press } = keyboard(t);
  const next = pressed("Buy");
  const counting = beforeTransaction("Swap");
  press("Escape");
  assert.equal(await counting, false);
  next.built();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(shown.at(-1)?.action, "Buy");
  shown.at(-1)!.proceed();
  assert.equal(await next.sent, true);
});

test("once the countdown is over, Escape is the form's while the wallet asks", async (t) => {
  const { shown } = install(t, true);
  const { behind, press } = keyboard(t);
  const wallet = Promise.withResolvers<void>();
  const sent = fromPress(async (own) => {
    const go = await beforeTransaction("Swap", undefined, own);
    await wallet.promise;
    return go;
  });
  shown[0]!.proceed();
  press("Escape");
  wallet.resolve();
  assert.equal(await sent, true);
  assert.deepEqual(behind, ["Escape"]);
});

test("with the countdown off, Escape closes the form and the trade goes on", async (t) => {
  install(t, false);
  const { behind, press } = keyboard(t);
  const trade = pressed("Swap");
  press("Escape");
  trade.built();
  assert.equal(await trade.sent, true);
  assert.deepEqual(behind, ["Escape"]);
});

test("Escape right at the start of the countdown stops Sell all: the wallet is never asked", async (t) => {
  const { sellAllCoins } = await import("./trade/sell-all-send.ts");
  const { batchWorld } = await import("../../../test/fixtures/social/trade/batch-fixtures.ts");
  const { fixtureCoinType } = await import("../../../test/fixtures/social/trade/trade-fixtures.ts");
  const wallet = `0x${"e1".repeat(32)}`;
  const world = batchWorld(wallet);
  const counted: string[] = [];
  t.after(installTransactionDelay(true, (request) => {
    if (!request) return;
    counted.push(request.action);
    queueMicrotask(() => document.body.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  }, () => undefined, new AbortController().signal));
  const coins = [{ coinType: fixtureCoinType("MOON"), symbol: "MOON", atoms: "7", minOut: 30n }];
  const end = await sellAllCoins({ batch: async () => world.deps }, { payout: "sui", slippageBps: 100, walletAddress: wallet, coins });
  assert.deepEqual([counted, end.stopped?.kind, end.sold, world.signed, world.sent], [["Sell all"], "cancelled", [], [], []]);
});

test("changing wallets during a quick buy cannot sign with the replacement wallet", async (t) => {
  const { createActionController } = await import("../launchpad/transaction/controller.ts");
  const { createFixtureChain, fixtureBuyAdapter, fixturePrivySigner, fixtureWalletSigner, FIXTURE_LAUNCH_ID, NON_PRODUCTION_MANIFEST } =
    await import("../../../test/fixtures/launchpad/transaction/fixtures.ts");
  const { shown } = install(t, true);
  const fixture = createFixtureChain();
  const onRequest = t.mock.fn();
  let wallet = fixtureWalletSigner({ onRequest });
  const controller = createActionController({
    adapter: fixtureBuyAdapter,
    chain: { client: fixture.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" },
    signers: { kinds: ["wallet", "privy"], current: () => wallet, connect: async () => wallet },
    input: { launchId: FIXTURE_LAUNCH_ID, amount: "12.5" },
    newReviewId: () => "review",
  });
  const settled = Promise.withResolvers<string>();
  const unsubscribe = controller.subscribe(() => {
    const { phase } = controller.getState();
    if (phase === "failed" || phase === "succeeded" || phase === "blocked") settled.resolve(phase);
  });
  t.after(unsubscribe);
  controller.submit({ confirmInWallet: true });
  wallet = fixturePrivySigner({ onRequest });
  shown[0]!.proceed();
  assert.equal(await settled.promise, "failed");
  assert.equal(onRequest.mock.callCount(), 0);
  assert.equal(fixture.calls.execute, 0);
});

test("a press for a form that is already gone takes no Escape and sends nothing", async (t) => {
  const { shown } = install(t, true);
  const { behind, press } = keyboard(t);
  await fromPress(async (claim) => {
    press("Escape");
    assert.equal(await beforeTransaction("Claim", undefined, claim), false);
  }, AbortSignal.abort());
  assert.deepEqual([shown, behind], [[], ["Escape"]]);
});
