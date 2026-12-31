import assert from "node:assert/strict";
import test from "node:test";

import { randomFrom } from "../../../../test/fixtures/random.ts";
import { NO_PRESS, pressStep, type PressEvent } from "./trade-press.ts";

const TRADES = ["buy 10", "buy 10.0", "sell 10"] as const;
type Side = "buy" | "sell";
const sideOf = (trade: string) => trade.split(" ")[0] as Side;

/** `exact`: the form asks for its exact price before it sends, as a pool's does. The others send at once, and may come back with a worse price. */
for (const exact of [true, false]) test(`whatever the order of presses, edits, refusals and late answers, one press sends one trade: the one on screen (${exact ? "a form with exact prices" : "a form that sends at once"})`, () => {
  const seen = { sent: 0, fees: 0, repeats: 0, moved: 0, left: 0 };
  for (let run = 0; run < 3_000; run += 1) {
    const random = randomFrom(run);
    let state = NO_PRESS;
    let trade: typeof TRADES[number] = "buy 10";
    let closed = false;
    /** What the world knows, apart from the form: the trade that runs, and those that may still go through. */
    let running: number | null = null;
    let open: readonly Readonly<{ id: number; side: Side }>[] = [];
    const terms = () => closed ? null : JSON.stringify([trade, open.map(({ id }) => id)]);
    const second = () => open.some(({ side }) => side === sideOf(trade));
    /** What the trader last pressed on. */
    let onScreen = { terms: "", asks: false, maxFeeMist: null as string | null, minOut: 0n };
    const trail: string[] = [];
    const step = (event: PressEvent) => {
      const before = state;
      trail.push(JSON.stringify(event, (_, value: unknown) => typeof value === "bigint" ? String(value) : value));
      state = pressStep(state, event);
      const { press } = state;
      if (press?.at !== "sending" || before.press?.at === "sending") return;
      const told = `run ${run}: ${trail.join(" ")}`;
      assert.equal(running, null, `a second trade beside one that runs. ${told}`);
      assert.deepEqual([press.terms, terms()], [onScreen.terms, onScreen.terms], `not the trade on screen. ${told}`);
      assert.equal(press.maxFeeMist, onScreen.maxFeeMist, `a fee the press did not show. ${told}`);
      assert.ok(press.minOut >= onScreen.minOut, `less than the press showed. ${told}`);
      if (second()) assert.ok(onScreen.asks, `a second trade nobody was asked about. ${told}`);
      running = press.id;
      seen.sent += 1;
      seen.fees += press.maxFeeMist === null ? 0 : 1;
      seen.repeats += second() ? 1 : 0;
    };
    const press = (minOut: bigint) => {
      const { press: here } = state;
      const confirms = here?.at === "pricing" && minOut < here.minOut;
      if (here?.at === "pricing" && !confirms) return;
      if (here?.at !== "sending") onScreen = { terms: terms()!, asks: here !== null && second(), maxFeeMist: here?.maxFeeMist ?? null, minOut };
      seen.moved += confirms ? 1 : 0;
      step({ type: "press", terms: terms()!, second: second(), minOut, ...(exact ? { confirms } : { direct: true }) });
    };
    const changed = () => step({ type: "shown", terms: terms() });
    for (let turn = 0; turn < 60; turn += 1) {
      // Weighted, so that a run gets past its first question often enough.
      const acts = {
        price() {
          // The form answers with its exact price. A worse one is shown, and waits for a press.
          if (state.press?.at === "pricing" && state.press.minOut <= 1n) step({ type: "send", id: state.press.id, terms: terms()! });
        },
        edit() {
          trade = random.pick(TRADES);
          changed();
        },
        leave: () => step({ type: "drop" }),
        close() {
          closed = true;
          changed();
          closed = false;
          changed();
        },
        answer() {
          if (running === null) return;
          const id = running;
          running = null;
          seen.left += state.press?.left ? 1 : 0;
          const side = sideOf(JSON.parse(state.press!.terms)[0]);
          random.pick([
            () => step({ type: "end", id }),
            () => step({ type: "fee", id, maxFeeMist: String(random.below(9)) }),
            () => {
              if (!exact) step({ type: "worse", id });
            },
            () => {
              open = [...open, { id, side }];
              step({ type: "end", id });
              changed();
            },
          ])();
          if (state.press?.at === "sending") step({ type: "end", id });
        },
        settle() {
          const over = random.pick([...open, null]);
          open = open.filter((one) => one !== over);
          changed();
        },
        /** One was sent in another tab. */
        elsewhere() {
          if (open.length > 2) return;
          open = [...open, { id: -turn, side: random.pick(["buy", "sell"]) }];
          changed();
        },
        /** An answer that comes twice, or for a trade that is over. */
        again: () => step({ type: random.pick(["end", "worse"] as const), id: 0 }),
      };
      const { price, answer, ...rest } = acts;
      const tap = () => press(BigInt(random.below(3)));
      random.pick([tap, tap, tap, tap, tap, tap, price, price, price, answer, answer, answer, ...Object.values(rest)])();
    }
    // Nobody is locked out: at most a repeat question, the price and its change.
    if (running !== null) step({ type: "end", id: running });
    running = null;
    const goes = exact ? "pricing" : "sending";
    for (let tries = 0; tries < 2 && state.press?.at !== goes; tries += 1) press(9n);
    assert.equal(state.press?.at, goes, `run ${run}: locked`);
  }
  for (const [what, times] of Object.entries(seen)) assert.ok(times > 200 || (what === "moved" && !exact), `${what}: only ${times}`);
});

test("a yes to a worse price is a yes to the price on screen then", () => {
  const press = (minOut: bigint) => ({ type: "press", terms: "buy", second: false, minOut, direct: true }) as const;
  const first = pressStep(NO_PRESS, press(100n));
  const stopped = pressStep(first, { type: "worse", id: 1 });
  assert.equal(stopped.press?.at, "question");
  assert.equal(pressStep(stopped, press(60n)).press?.minOut, 60n);
  assert.equal(pressStep(pressStep(first, { type: "fee", id: 1, maxFeeMist: "5" }), press(60n)).press?.minOut, 100n, "a fee question leaves the least as it was");
});
