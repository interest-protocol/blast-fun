import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { PublicError } from "#web/lib/errors.ts";
import type { OlderCandles } from "./use-older-seconds.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useOlderSeconds } = await import("./use-older-seconds.ts");

test("older seconds that never come are asked for a few times, then only when the viewer goes further back", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const candles = [{ bucketStart: 60_000, open: "1", high: "1", low: "1", close: "1", volumeQuote: 1n, trades: 1 }];
  const venue = { state: "available", provenance: {}, data: { poolKey: "cetus:0x1", interval: "1s", candles, truncated: true } };
  const state = { key: "1s|live", curve: { state: "loading" }, venue, migration: null } as never;
  let asked = 0;
  let retryAfterSeconds: number | undefined = 30;
  const read = async () => { asked += 1; throw new PublicError("busy", { code: "rate_limited", retryAfterSeconds }); };
  let older: OlderCandles | null = null;
  function Chart() {
    ({ older } = useOlderSeconds(state, true, read));
    return null;
  }
  const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")));
  t.after(async () => { await act(async () => root.unmount()); });
  await act(async () => root.render(<Chart />));
  const ask = (at: number) => act(async () => older!.ask(130, at));
  const pass = (ms: number) => act(async () => { t.mock.timers.tick(ms); });

  await ask(60_000);
  await pass(29_000);
  await ask(60_000);
  assert.equal(asked, 1, "the server said when to come back");
  await pass(1_000);
  retryAfterSeconds = undefined;
  for (let hour = 0; hour < 60; hour += 1) { await ask(60_000 + hour * 1_000); await pass(60_000); }
  assert.equal(asked, 5, "an open tab stops asking");
  await ask(90_000);
  assert.equal(asked, 6, "the viewer went back");
  await ask(80_000);
  assert.equal(asked, 6, "one at a time");
  await pass(80_000);
  await ask(80_000);
  assert.equal(asked, 7, "going back during the wait still counts after it");
});

const second = (at: number, trades = 1) => ({ bucketStart: at * 1_000, open: "1", high: "1", low: "1", close: "1", volumeQuote: BigInt(trades), trades });
const chart = (candles: readonly object[], truncated: boolean) => ({ key: "1s|live", curve: { state: "loading" }, migration: null, venue: { state: "available", provenance: {}, data: { poolKey: "cetus:0x1", interval: "1s", candles, truncated } } }) as never;

/** A chart whose connection was lost: `lose` a second, and see what it asked for. */
async function losing(t: import("node:test").TestContext, answer: () => readonly object[] | Promise<readonly object[]>) {
  const requests: number[] = [];
  const read = async (_pool: string, request: { to: number }) => { requests.push(request.to); return { candles: await answer() as never, through: 1_000_000 }; };
  let shown: ReturnType<typeof useOlderSeconds> | null = null;
  function Chart({ state, live = true }: { state: never; live?: boolean }) {
    shown = useOlderSeconds(state, live, read);
    return null;
  }
  const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")));
  t.after(async () => { await act(async () => root.unmount()); });
  await act(async () => root.render(<Chart state={chart([second(119), second(120)], false)} />));
  assert.deepEqual([requests.length, shown!.older], [0, null]);
  const render = (candles: readonly object[], live = true) => act(async () => root.render(<Chart live={live} state={chart(candles, true)} />));
  return {
    requests,
    render,
    lose: (at: number) => render([{ ...second(at, 0), unseen: true }]),
    trades: () => (shown!.state as unknown as { venue: { data: { candles: { trades: number }[] } } }).venue.data.candles.map(({ trades }) => trades),
  };
}

test("a second the connection was lost in is asked for wherever the viewer is, on a chart that holds the rest", async (t) => {
  const { requests, lose, trades } = await losing(t, () => [second(119), second(120, 201)]);
  await lose(120);
  assert.deepEqual(requests, [180_000]);
  assert.deepEqual(trades(), [1, 201]);
});

test("an answer from before Live corrected a second and lost it again is asked for once more", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const early = Promise.withResolvers<readonly object[]>();
  const answers = [early.promise, [second(120, 7)]];
  const { requests, lose, render, trades } = await losing(t, () => answers.shift()!);
  await lose(120);
  await render([second(120, 7), second(121)]);
  await render([{ ...second(120, 0), unseen: true }, second(121)]);
  await act(async () => early.resolve([second(120, 5)]));
  assert.deepEqual([requests.length, trades()], [1, [1, 0, 1]]);
  await act(async () => { t.mock.timers.tick(5_000); });
  assert.deepEqual([requests.length, trades()], [2, [1, 7, 1]]);
});

test("seconds lost one after another keep no read from landing", async (t) => {
  const answers: ((candles: readonly object[]) => void)[] = [];
  const { requests, lose, render, trades } = await losing(t, () => new Promise((resolve) => answers.push(resolve)));
  await lose(120);
  await render([{ ...second(120, 0), unseen: true }, second(130)]);
  await render([{ ...second(130, 0), unseen: true }]);
  await act(async () => answers.shift()!([second(120, 9)]));
  assert.deepEqual(trades(), [1, 9, 0]);
  await act(async () => answers.shift()!([second(130, 8)]));
  assert.deepEqual([requests.length, trades()], [2, [1, 9, 8]]);
});

test("a second that never comes is asked for five times, and the next one lost gets its own", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { requests, lose, render } = await losing(t, () => [second(119)]);
  await lose(120);
  assert.equal(requests.length, 1, "an answer without it is no reason to ask at once");
  for (let minute = 0; minute < 30; minute += 1) await act(async () => { t.mock.timers.tick(60_000); });
  assert.equal(requests.length, 5);
  await render([{ ...second(120, 0), unseen: true }, second(240)]);
  await render([{ ...second(240, 0), unseen: true }]);
  assert.deepEqual(requests.slice(5), [300_000]);
});

test("a second given up on stays so while others come and go, and none of them waits for good", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { requests, lose, render } = await losing(t, () => [second(119), second(260)]);
  const wait = async () => { for (let minute = 0; minute < 30; minute += 1) await act(async () => { t.mock.timers.tick(60_000); }); };
  await lose(120);
  await wait();
  assert.equal(requests.length, 5);
  await render([{ ...second(120, 0), unseen: true }], false);
  await render([{ ...second(120, 0), unseen: true }]);
  await wait();
  assert.equal(requests.length, 5, "leaving Live and coming back is no reason to start over");
  await render([{ ...second(120, 0), unseen: true }, second(260)]);
  await render([{ ...second(260, 0), unseen: true }]);
  await wait();
  assert.deepEqual(requests.slice(5), [300_000], "the new one came at once, and the old one is not asked for again");
  await render([{ ...second(260, 0), unseen: true }, second(400)]);
  await render([{ ...second(400, 0), unseen: true }, second(460)]);
  await render([{ ...second(460, 0), unseen: true }]);
  await act(async () => { t.mock.timers.tick(5_000); });
  assert.deepEqual(requests.slice(6), [420_000, 480_000], "the second lost after it does not wait for all of its tries");
});

test("a second that did not come has its turn again, however many are lost after it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { requests, lose, render } = await losing(t, () => [second(119)]);
  await lose(120);
  for (const at of [180, 240, 300]) {
    await render([{ ...second(at - 60, 0), unseen: true }, second(at)]);
    await render([{ ...second(at, 0), unseen: true }]);
    await act(async () => { t.mock.timers.tick(5_000); });
  }
  await act(async () => { t.mock.timers.tick(10_000); });
  assert.deepEqual(requests, [180_000, 240_000, 180_000, 300_000]);
});

test("leaving Live and coming back does not cut the wait after a read that brought nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { requests, lose, render } = await losing(t, () => [second(119)]);
  await lose(120);
  await render([{ ...second(120, 0), unseen: true }], false);
  await render([{ ...second(120, 0), unseen: true }]);
  assert.equal(requests.length, 1);
  await act(async () => { t.mock.timers.tick(5_000); });
  assert.equal(requests.length, 2);
});
