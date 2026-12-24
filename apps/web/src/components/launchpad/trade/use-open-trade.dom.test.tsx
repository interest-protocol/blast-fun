import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { fixtureWalletSigner, NON_PRODUCTION_MANIFEST } from "../../../../test/fixtures/launchpad/transaction/fixtures.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { createTradeFixtureChain, TRADE_LAUNCH_ID } from "../../../../../../packages/core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import { createCurveTradeControllers, followPendingTrade, leaveTrades } from "./curve-trade-provider-model";
import { leftOpen, lookForOpenTrade } from "./open-trade";
import { readTradeSettlement } from "#web/components/social/trade/trade-settlement.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useOpenTrade } = await import("./use-open-trade");
type LastTrade = import("./use-open-trade").LastTrade;

const signer = fixtureWalletSigner();
const place = { launchId: TRADE_LAUNCH_ID, address: signer.address };

/** A 10 SUI buy whose answer got lost, by the controllers a form holds. */
async function lostBuy(t: TestContext) {
  window.localStorage.clear();
  const fixture = createTradeFixtureChain({ execution: "unknown" });
  fixture.state.confirmation = "pending";
  const controllers = createCurveTradeControllers({
    chain: { client: fixture.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" },
    signers: { kinds: ["wallet"], current: () => signer, connect: async () => signer },
    launchId: TRADE_LAUNCH_ID,
    commitOutcome: () => {},
  });
  controllers.buy.edit({ ...controllers.buy.getState().input, amount: "10" });
  controllers.buy.submit({ confirmInWallet: true });
  await reach(() => controllers.buy.getState().phase === "ambiguous");
  t.after(() => window.localStorage.clear());
  return { fixture, controllers };
}

async function reach(done: () => boolean) {
  for (let turn = 0; turn < 500 && !done(); turn += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(done());
}

/** The page is loaded again a minute after the press: no form is on the trade. */
function reload(controllers: Awaited<ReturnType<typeof lostBuy>>["controllers"]) {
  leaveTrades(controllers);
  const [key] = Object.keys(window.localStorage);
  const kept = JSON.parse(window.localStorage.getItem(key!)!);
  window.localStorage.setItem(key!, JSON.stringify({ ...kept, atMs: kept.atMs - 60_000 }));
}

type Client = Awaited<ReturnType<typeof lostBuy>>["fixture"]["client"];

const lookOn = (client: Client, ends: string[]) => lookForOpenTrade(place, (digest) => readTradeSettlement(client, digest), () => true, ({ side }, end) => void ends.push(`${side} ${end}`));

async function form(t: TestContext, client: Client, ends: string[] = []) {
  let last: LastTrade | null = null;
  function Form() {
    last = useOpenTrade({ launchId: place.launchId, wallet: place, here: true, look: () => lookOn(client, ends), onOver() {} });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const close = () => act(async () => root.unmount());
  t.after(close);
  await act(async () => root.render(<Form />));
  return { ends, last: () => last, close };
}

test("after a reload the form knows of the lost buy: it warns, and says so once when the buy lands after all", async (t) => {
  const { fixture, controllers } = await lostBuy(t);
  const before = await form(t, fixture.client);
  assert.equal(before.last(), null, "its own form is still on it");
  await before.close();
  reload(controllers);
  const page = await form(t, fixture.client);
  await waitFor(() => page.last()?.now === "unsure", "the warning", 750);
  assert.equal(page.last()?.side, "buy");
  fixture.state.confirmation = "checkpointed";
  await waitFor(() => page.last() === null, "the landed buy", 5_000);
  assert.deepEqual(page.ends, ["buy confirmed"]);
  assert.equal(leftOpen(place), null, "and nothing is left to look for");
});

/** Lets the time pass, second by second. */
const waiter = (t: TestContext) => async (ms: number) => {
  for (let passed = 0; passed < ms; passed += 1_000) {
    t.mock.timers.tick(1_000);
    await act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
  }
};

for (const back of [false, true]) {
  test(`a buy that lands long after its page was left is told once${back ? ", with a form of the coin open again" : ""}`, async (t) => {
    const { fixture, controllers } = await lostBuy(t);
    const state = controllers.buy.getState();
    if (state.phase !== "ambiguous") return assert.fail(state.phase);
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
    const wait = waiter(t);
    const ends: string[] = [];
    followPendingTrade(fixture.client, controllers.buy, state.digest, () => true, () => lookOn(fixture.client, ends));
    leaveTrades(controllers);
    await wait(40_000);
    const page = back ? await form(t, fixture.client, ends) : null;
    if (page) assert.equal(page.last()?.now, "unsure", "the form does not wait another half minute");
    fixture.state.confirmation = "checkpointed";
    await wait(60_000);
    assert.deepEqual(ends, ["buy confirmed"]);
    assert.equal(page?.last() ?? null, null);
    assert.equal(leftOpen(place), null);
  });
}

test("a form waits half a minute for a lost buy, then is free with the amount in place and leaves the buy open", async (t) => {
  const { fixture, controllers } = await lostBuy(t);
  const state = controllers.buy.getState();
  if (state.phase !== "ambiguous") return assert.fail(state.phase);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  followPendingTrade(fixture.client, controllers.buy, state.digest, () => true, () => {});
  const wait = waiter(t);
  await wait(29_000);
  assert.equal(controllers.buy.getState().phase, "ambiguous");
  assert.equal(leftOpen(place), null);
  await wait(2_000);
  assert.deepEqual([controllers.buy.getState().phase, controllers.buy.getState().input.amount], ["editing", "10"]);
  assert.match(leftOpen(place) ?? "", new RegExp(state.digest));
});

test("a buy that settles in its own form is not kept", async (t) => {
  const { fixture, controllers } = await lostBuy(t);
  assert.equal(Object.keys(window.localStorage).length, 1);
  fixture.state.confirmation = "checkpointed";
  controllers.buy.recheck();
  await reach(() => controllers.buy.getState().phase === "succeeded");
  assert.equal(Object.keys(window.localStorage).length, 0);
});
