import assert from "node:assert/strict";
import test from "node:test";

import { randomFrom } from "../../../../test/fixtures/random.ts";
import { isHeld, mayBeSecond, NO_PRESS, pressStep, type PressedTrade, type PressEvent } from "./trade-press.ts";

const TRADES: Readonly<Record<string, PressedTrade>> = {
  "buy 10": { wallet: "0x1", coin: "KSTL", side: "buy" },
  "buy 10.0": { wallet: "0x1", coin: "KSTL", side: "buy" },
  "sell 10": { wallet: "0x1", coin: "KSTL", side: "sell" },
};
const recheck = async () => "pending" as const;

test("whatever the order of presses, edits, refusals and late answers, one press sends one trade: the one on screen", () => {
  const seen = { sent: 0, fees: 0, repeats: 0, moved: 0, left: 0 };
  for (let run = 0; run < 3_000; run += 1) {
    const random = randomFrom(run);
    let state = NO_PRESS;
    let terms = "buy 10";
    /** What the world knows, apart from the form: the trade that runs, and those that may still go through. */
    let running: number | null = null;
    const open = new Map<number, PressedTrade>();
    /** What the trader last pressed on. */
    let onScreen = { terms, asks: false, maxFeeMist: null as string | null, minOut: 0n };
    const trail: string[] = [];
    const step = (event: PressEvent) => {
      const before = state;
      trail.push(JSON.stringify(event, (_, value: unknown) => typeof value === "bigint" ? String(value) : value));
      state = pressStep(state, event);
      const { press } = state;
      if (press?.at !== "sending" || before.press?.at === "sending") return;
      const told = `run ${run}: ${trail.join(" ")}`;
      assert.equal(running, null, `a second trade beside one that runs. ${told}`);
      assert.deepEqual([press.terms, terms], [onScreen.terms, onScreen.terms], `not the trade on screen. ${told}`);
      assert.equal(press.maxFeeMist, onScreen.maxFeeMist, `a fee the press did not show. ${told}`);
      assert.ok(press.minOut >= onScreen.minOut, `less than the press showed. ${told}`);
      const second = [...open.values()].some(({ side }) => side === TRADES[terms]!.side);
      if (second) assert.ok(onScreen.asks, `a second trade nobody was asked about. ${told}`);
      running = press.id;
      seen.sent += 1;
      seen.fees += press.maxFeeMist === null ? 0 : 1;
      seen.repeats += second ? 1 : 0;
    };
    for (let turn = 0; turn < 60; turn += 1) {
      const { press } = state;
      // Weighted, so that a run gets past its first question often enough.
      const acts = {
        press() {
          const minOut = BigInt(random.below(3));
          const confirms = press?.at === "pricing" && minOut < press.minOut;
          if (press?.at === "pricing" && !confirms) return;
          if (!isHeld(state)) onScreen = { terms, asks: press !== null && mayBeSecond(state, TRADES[terms]!), maxFeeMist: press?.maxFeeMist ?? null, minOut };
          seen.moved += confirms ? 1 : 0;
          step({ type: "press", terms, trade: TRADES[terms]!, minOut, warning: null, confirms });
        },
        price() {
          // The form answers with its exact price. A worse one is shown, and waits for a press.
          if (press?.at === "pricing" && press.minOut <= 1n) step({ type: "send", id: press.id, terms });
        },
        edit() {
          terms = random.pick(Object.keys(TRADES));
          step({ type: "shown", terms });
        },
        leave: () => step({ type: "drop" }),
        close() {
          step({ type: "shown", terms: null });
          step({ type: "shown", terms });
        },
        answer() {
          if (running === null) return;
          const id = running;
          running = null;
          seen.left += press?.left ? 1 : 0;
          const trade = TRADES[press!.terms]!;
          random.pick([
            () => step({ type: "end", id }),
            () => step({ type: "fee", id, maxFeeMist: String(random.below(9)) }),
            () => {
              open.set(id, trade);
              step({ type: "sent", id, trade, recheck });
              assert.ok(isHeld(state), "the form waits for it first");
            },
          ])();
        },
        settle() {
          const id = random.pick([...open.keys(), 0]);
          open.delete(id);
          step({ type: "settled", id });
        },
        wait: () => state.sent.forEach(({ id }) => step({ type: "late", id })),
        /** An answer that comes twice, or for a trade that is over. */
        again: () => step({ type: random.pick(["end", "settled", "late"] as const), id: 0 }),
      };
      const { press: tap, price, answer, ...rest } = acts;
      random.pick([tap, tap, tap, tap, price, price, price, answer, answer, answer, ...Object.values(rest)])();
      assert.deepEqual(state.sent.map(({ id }) => id), [...open.keys()], "only its own result clears a sent trade");
    }
    // Nobody is locked out: at most a repeat question, the price and its change.
    if (running !== null) step({ type: "end", id: running });
    running = null;
    state.sent.forEach(({ id }) => step({ type: "late", id }));
    for (let press = 0; press < 2 && state.press?.at !== "pricing"; press += 1) {
      onScreen = { terms, asks: state.press !== null && mayBeSecond(state, TRADES[terms]!), maxFeeMist: state.press?.maxFeeMist ?? null, minOut: 9n };
      step({ type: "press", terms, trade: TRADES[terms]!, minOut: 9n, warning: null, confirms: false });
    }
    assert.equal(state.press?.at, "pricing", `run ${run}: locked`);
  }
  for (const [what, times] of Object.entries(seen)) assert.ok(times > 200, `${what}: only ${times}`);
});
