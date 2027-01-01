import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ReactNode } from "react";

import type { SocialTradeQuoteRequest } from "@blast/core/modules/social/contracts/trades.ts";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

/** Quote overload recovery keeps the server minimum and spreads retries per answer. */

const dom = installTestDom();

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("../SignInGate");
const { fixtureCoinType, fixtureTradeQuote, fixtureWallet, FIXTURE_USDC } = await import("../../../../test/fixtures/social/trade/trade-fixtures.ts");
const { busyQuoteWaitMs, quoteGaveUp, TRADE_QUOTE_SERVER_REFRESH_MS, tradeQuoteDueInMs, DEFAULT_TRADE_QUOTE_POLICY } = await import("./trade-quotes");
type TradeQuoteAnswer = import("./trade-quotes").TradeQuoteAnswer;
const { useTradeQuoteQuery } = await import("./trade-quote-query");
type TradeQuoteState = import("./trade-quote-query").TradeQuoteState;

const KSTL = fixtureCoinType("KSTL");
const sell = (atoms: string): SocialTradeQuoteRequest => ({ in_coin: KSTL, out_coin: FIXTURE_USDC, side: "sell", amount_in: atoms });

const flush = async () => {
  for (let i = 0; i < 3; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 1)));
};

/** `tickets`: how many, or what each has of its own (null: that one is closed). */
type Props = Readonly<{ request: SocialTradeQuoteRequest | null; viewer: string | null; held?: boolean; now?: boolean; prefetch?: readonly SocialTradeQuoteRequest[]; tickets?: number | readonly (Partial<Props> | null)[]; policy?: Partial<import("./trade-quotes").TradeQuotePolicy> }>;

async function harness(t: TestContext, client = createTestQueryClient({ queries: { gcTime: 60_000, retryDelay: 0 } })) {
  t.mock.timers.enable({ apis: ["Date"], now: 1_791_000_000_000 });
  let now = Date.now();
  const timers = new Map<number, { at: number; run: () => void }>();
  let next = 1;
  const asked: SocialTradeQuoteRequest[] = [];
  const pending: { request: SocialTradeQuoteRequest; resolve: (answer: TradeQuoteAnswer) => void }[] = [];
  // A kit that answers in the same turn it is asked (as Blast mode's test kit does), or null: answered by hand.
  let atOnce: TradeQuoteAnswer | null = null;
  const read = (request: SocialTradeQuoteRequest, signal?: AbortSignal) =>
    new Promise<TradeQuoteAnswer>((resolve) => {
      asked.push(request);
      // A read that is cancelled answers nothing (`request_cancelled`).
      signal?.addEventListener("abort", () => {
        const at = pending.findIndex((out) => out.resolve === resolve);
        if (at >= 0) pending.splice(at, 1);
        resolve({ status: "error" });
      });
      if (atOnce !== null) resolve(atOnce);
      else pending.push({ request, resolve });
    });
  const clock = {
    after: (run: () => void, ms: number) => {
      const id = next++;
      timers.set(id, { at: now + ms, run });
      return id;
    },
    clear: (handle: unknown) => void timers.delete(handle as number),
  };
  const latest: TradeQuoteState[] = [];
  let renders = 0;
  function Probe({ props, ticket }: Readonly<{ props: Props; ticket: number }>) {
    latest[ticket] = useTradeQuoteQuery({ read, request: props.request, held: props.held === true, now: props.now === true, timers: clock, policy: props.policy, prefetch: props.prefetch });
    renders += 1;
    return null;
  }
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  const tree = (props: Props): ReactNode =>
    withQueryClient(
      client,
      <SocialViewerProvider callsign={props.viewer} getAccessToken={async () => null} signedIn={props.viewer !== null}>
        {(typeof props.tickets === "object" ? props.tickets : Array.from({ length: props.tickets ?? 1 }, () => ({})))
          .map((own, ticket) => own && <Probe key={ticket} props={{ ...props, ...own }} ticket={ticket} />)}
      </SocialViewerProvider>,
    );
  return {
    client,
    timers,
    asked,
    renders: () => renders,
    peek: (ticket = latest.length - 1) => latest[ticket]!,
    answerAtOnce(answer: TradeQuoteAnswer | null) {
      atOnce = answer;
    },
    now: () => now,
    async show(props: Props) {
      await act(async () => root.render(tree(props)));
      await flush();
    },
    /** `apart`: of two tickets' timers for one moment, the second runs once the first one's answer is here, before React draws it. */
    async advance(ms: number, { apart = false } = {}) {
      const until = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (due === undefined) break;
        // Two tickets' timers for one moment both run before React draws.
        const together = [...timers.entries()].filter(([, timer]) => timer.at === due[1].at);
        for (const [id] of together) timers.delete(id);
        t.mock.timers.tick(due[1].at - now);
        now = due[1].at;
        await act(async () => {
          for (const [, timer] of together) {
            timer.run();
            if (apart) await new Promise((resolve) => setTimeout(resolve, 1));
          }
          // A kit that answers at once has answered before React draws what the timer set (as outside a test,
          // where that draw waits for the scheduler): let its answer land first.
          if (atOnce !== null) await new Promise((resolve) => setTimeout(resolve, 0));
        });
        await flush();
      }
      t.mock.timers.tick(until - now);
      now = until;
      await flush();
    },
    async answer(offered = true) {
      const out = pending.shift();
      assert.ok(out, "a quote is out");
      const quote = fixtureTradeQuote(out.request, offered ? { signedIn: true, nowMs: now, wallet: fixtureWallet() } : { signedIn: false, nowMs: now });
      await act(async () => out.resolve({ status: "ok", quote }));
      await flush();
    },
    async refuse(answer: TradeQuoteAnswer) {
      const out = pending.shift();
      assert.ok(out, "a quote is out");
      await act(async () => out.resolve(answer));
      await flush();
    },
    async close() {
      await act(async () => root.unmount());
      container.parentNode?.removeChild(container);
    },
  };
}

const busy = (retryAfterSeconds: number | null = 5): TradeQuoteAnswer => ({ status: "refused", code: "quote_busy", retryAfterSeconds, httpStatus: 503 });

function visibilityControl(t: TestContext) {
  let visibility: DocumentVisibilityState = "visible";
  t.mock.getter(dom.document, "visibilityState", () => visibility);
  return async (next: DocumentVisibilityState) => {
    visibility = next;
    await act(async () => dom.document.dispatchEvent(new dom.window.Event("visibilitychange")));
    await flush();
  };
}

test("quote_busy always recovers by default using a positive finite header or the shared five second fallback", () => {
  for (const [seconds, expected] of [[null, 5_000], [0, 5_000], [-1, 5_000], [Number.NaN, 5_000], [Number.POSITIVE_INFINITY, 5_000], [9, 9_000]] as const) {
    assert.equal(tradeQuoteDueInMs({ quote: null, failure: { code: "quote_busy", retryAfterSeconds: seconds } }, 0, DEFAULT_TRADE_QUOTE_POLICY), expected);
  }
});

test("an outage is asked again on its own after its Retry-After or five seconds; other failures wait for a new question", () => {
  const due = (code: string | null, retryAfterSeconds: number | null) => tradeQuoteDueInMs({ quote: null, failure: { code, retryAfterSeconds } }, 0, DEFAULT_TRADE_QUOTE_POLICY);
  assert.equal(due("service_unavailable", null), 5_000);
  assert.equal(due("service_unavailable", 8), 8_000);
  assert.equal(due("invalid_request", null), null);
});

test("an overload answer samples one additive jitter and preserves its deadline across rerenders, hidden tabs and held trades", async (t) => {
  const visible = visibilityControl(t);
  const h = await harness(t);
  // Finish React’s first-render setup before observing quote retry randomness.
  await h.show({ request: null, viewer: "kai", now: true });
  const random = t.mock.method(Math, "random", () => 0.5);
  t.after(() => h.close());
  const props = { request: sell("1000"), viewer: "kai", now: true };
  h.answerAtOnce(busy());
  await h.show(props);
  assert.equal(h.peek().error?.code, "quote_busy");
  assert.equal(h.peek().error?.retryAfterSeconds, 5, "diagnostics retain the server minimum");
  const sampled = random.mock.callCount();
  assert.equal(sampled, 1, "one sample for this actual overload answer");
  await h.advance(1_000);
  await h.show({ ...props, held: true });
  await visible("hidden");
  await h.advance(2_000);
  await h.show({ ...props, held: false });
  await visible("visible");
  await h.show(props);
  await h.advance(2_499);
  assert.equal(h.asked.length, 1, "no request before the original 5.5 second deadline");
  assert.equal(random.mock.callCount(), sampled, "visibility and renders never resample");
  h.answerAtOnce(null);
  await h.advance(1);
  assert.equal(h.asked.length, 2);
  assert.equal(random.mock.callCount(), sampled, "an in-flight retry creates no new error sample");
});

test("the server minimum is never shortened and each successive overload answer gets its own jitter", async (t) => {
  const h = await harness(t);
  const random = t.mock.method(Math, "random", () => 0.75);
  t.after(() => h.close());
  h.answerAtOnce(busy(9));
  await h.show({ request: sell("1000"), viewer: "kai", now: true });
  const firstError = h.client.getQueryCache().getAll()[0]!.state.error;
  await h.advance(9_749);
  assert.equal(h.asked.length, 1);
  await h.advance(1);
  assert.equal(h.asked.length, 2);
  assert.notEqual(h.client.getQueryCache().getAll()[0]!.state.error, firstError, "a new response owns a new error and jitter");
  assert.equal(random.mock.callCount(), 2, "one sample for each actual overload answer");
  await h.advance(9_749);
  assert.equal(h.asked.length, 2, "the next response owns its own deadline");
  h.answerAtOnce(null);
  await h.advance(1);
  assert.equal(h.asked.length, 3);
});

test("a viewer change at the same error timestamp owns a new jitter and timer", async (t) => {
  let sample = 0.1;
  const h = await harness(t);
  const random = t.mock.method(Math, "random", () => sample);
  t.after(() => h.close());
  h.answerAtOnce(busy());
  await h.show({ request: sell("1000"), viewer: "kai", now: true });
  const firstQuery = h.client.getQueryCache().getAll()[0]!;
  sample = 0.9;
  await h.show({ request: sell("1000"), viewer: "mira", now: true });
  assert.equal(h.asked.length, 2);
  const secondQuery = h.client.getQueryCache().getAll()[1]!;
  assert.notEqual(secondQuery.state.error, firstQuery.state.error);
  assert.equal(random.mock.callCount(), 2, "each viewer’s own error samples once");
  assert.equal(secondQuery.state.errorUpdatedAt, firstQuery.state.errorUpdatedAt, "the error object and full viewer key distinguish equal timestamps");
  await h.advance(5_899);
  assert.equal(h.asked.length, 2, "Kai's earlier deadline cannot retry Mira's quote");
  h.answerAtOnce(null);
  await h.advance(1);
  assert.equal(h.asked.length, 3);
});

const full = (retryAfterSeconds: number | null = 1): TradeQuoteAnswer => ({ status: "refused", code: "busy", retryAfterSeconds, httpStatus: 503 });

test("a full server is asked again after 1, 2, 4, 8 and 15 s, each spread over as much again, and then no more", () => {
  const waits = (spread: number) => [1, 2, 3, 4, 5, 6].map((answers) => busyQuoteWaitMs(answers, 1, spread));
  assert.deepEqual(waits(0), [1_000, 2_000, 4_000, 8_000, 15_000, null]);
  assert.deepEqual(waits(0.5), [1_500, 3_000, 6_000, 12_000, 22_500, null]);
  assert.equal(busyQuoteWaitMs(1, 7, 0.5), 7_500, "never before the server's own Retry-After");
});

test("a price refused as busy is asked less and less, stops, and starts over on Retry", async (t) => {
  const h = await harness(t);
  t.mock.method(Math, "random", () => 0.5);
  t.after(() => h.close());
  const props = { request: sell("1000"), viewer: "kai", now: true };
  h.answerAtOnce(full());
  await h.show(props);
  for (const [at, wait] of [1_500, 3_000, 6_000, 12_000, 22_500].entries()) {
    assert.equal(h.peek().error?.waitMs, wait);
    assert.equal(quoteGaveUp(h.peek()), false);
    await h.advance(wait - 1);
    assert.equal(h.asked.length, at + 1, `not before ${wait} ms`);
    await h.advance(1);
    assert.equal(h.asked.length, at + 2);
  }
  assert.equal(quoteGaveUp(h.peek()), true);
  await h.advance(600_000);
  assert.equal(h.asked.length, 6, "nothing more on its own");
  await act(async () => h.peek().refresh({ cancel: true }));
  await flush();
  assert.equal(h.asked.length, 7);
  assert.equal(h.peek().error?.waitMs, 1_500, "Retry starts the waits over");
  h.answerAtOnce(null);
  await h.advance(1_500);
  await h.answer();
  assert.equal(h.peek().error, null);
  assert.ok(h.peek().quote);
});

test("another amount, and coming back to the first, each start the waits over", async (t) => {
  const h = await harness(t);
  t.mock.method(Math, "random", () => 0);
  t.after(() => h.close());
  h.answerAtOnce(full());
  await h.show({ request: sell("1000"), viewer: "kai", now: true });
  await h.advance(3_000);
  assert.equal(h.peek().error?.waitMs, 4_000);
  await h.show({ request: sell("2000"), viewer: "kai", now: true });
  assert.equal(h.peek().error?.waitMs, 1_000);
  await h.show({ request: sell("1000"), viewer: "kai", now: true });
  assert.equal(h.peek().error?.waitMs, 1_000);
});

test("a price on screen is asked again at its own pace, goes once the full server is no longer asked, and never comes back", async (t) => {
  const h = await harness(t);
  t.mock.method(Math, "random", () => 0);
  t.after(() => h.close());
  await h.show({ request: sell("1000"), viewer: "kai", now: true, policy: { serverRefreshMs: TRADE_QUOTE_SERVER_REFRESH_MS } });
  await h.answer(false);
  const old = h.peek().quote;
  assert.ok(old);
  h.answerAtOnce(full());
  await h.advance(TRADE_QUOTE_SERVER_REFRESH_MS);
  assert.equal(h.peek().error?.waitMs, 1_000, "busy has its own pace, not the 60 seconds");
  await h.advance(15_000);
  assert.equal(quoteGaveUp(h.peek()), false);
  assert.equal(h.peek().quote, old, "it stays while the page says that it checks again");
  await h.advance(15_000);
  const gone = (when: string) => assert.deepEqual([h.peek().quote, h.peek().shown], [null, null], when);
  assert.equal(quoteGaveUp(h.peek()), true);
  gone("after the last busy answer");
  const { length } = h.asked;
  await h.advance(600_000);
  assert.equal(h.asked.length, length, "neither pace asks any more");
  gone("ten minutes later");
  h.answerAtOnce(null);
  await act(async () => h.peek().refresh({ cancel: true }));
  await flush();
  assert.equal(h.peek().loading, true);
  gone("while Retry asks");
  await h.refuse(full());
  assert.equal(h.peek().error?.waitMs, 1_000);
  gone("when Retry is refused as busy too");
  await h.advance(1_000);
  await h.answer(false);
  assert.ok(h.peek().quote);
  assert.equal(h.peek().error, null);
});

test("two tickets with the same question ask a full server as often as one, and stop together", async (t) => {
  const h = await harness(t);
  t.mock.method(Math, "random", () => 0);
  t.after(() => h.close());
  const props = { request: sell("1000"), viewer: "kai", now: true, tickets: 2, policy: { serverRefreshMs: TRADE_QUOTE_SERVER_REFRESH_MS } };
  await h.show(props);
  await h.answer(false);
  assert.equal(h.asked.length, 1);
  await h.advance(TRADE_QUOTE_SERVER_REFRESH_MS);
  for (const [at, wait] of [1_000, 2_000, 4_000, 8_000, 15_000].entries()) {
    assert.equal(h.asked.length, at + 2, "one question out for both");
    await h.refuse(full());
    for (const ticket of [0, 1]) assert.equal(h.peek(ticket).error?.waitMs, wait);
    await h.advance(wait);
  }
  assert.equal(h.asked.length, 7);
  await h.refuse(full());
  for (const ticket of [0, 1]) assert.equal(quoteGaveUp(h.peek(ticket)), true);
  await h.advance(600_000);
  assert.equal(h.asked.length, 7, "nothing more on its own");
});

test("a ticket that joins a question, or leaves it, changes nothing about when it is asked", async (t) => {
  // After each of the six busy answers the second ticket takes up the question, and after the next one it is gone again.
  const question = { request: sell("1000"), now: true };
  const ways: Record<string, (Partial<Props> | null)[]> = {
    "at once": [question],
    "after its pause": [{ request: sell("1000"), now: false }],
    "with the amount read ahead": [{ request: sell("2000"), now: true, prefetch: [sell("1000")] }, question],
  };
  const waits = [1_000, 2_000, 4_000, 8_000, 15_000, null];
  for (const [how, second] of Object.entries(ways)) for (const joinsAfter of waits.keys()) {
    await t.test(`joins ${how}, after ${joinsAfter + 1} busy answers`, async (t) => {
      const h = await harness(t);
      t.mock.method(Math, "random", () => 0);
      t.after(() => h.close());
      const show = (other: Partial<Props> | null) => h.show({ ...question, viewer: "kai", tickets: [question, other] });
      const asked = () => h.asked.filter((request) => request.amount_in === "1000").length;
      const join = async (answers: number, wait: number | null) => {
        for (const props of second) await show(props);
        await h.advance(500);
        assert.equal(asked(), answers, "joining asks nothing");
        assert.equal(h.peek(1).error?.waitMs, wait, "it waits with the other, or offers Retry with it");
        return 500;
      };
      h.answerAtOnce(full());
      await show(null);
      for (const [at, wait] of waits.entries()) {
        assert.equal(asked(), at + 1);
        assert.equal(h.peek(0).error?.waitMs, wait);
        if (at === joinsAfter + 1) await show(at % 2 ? null : { request: sell("3000"), now: true });
        const waited = at === joinsAfter ? await join(at + 1, wait) : 0;
        await h.advance((wait ?? 600_000) - waited);
      }
      assert.equal(quoteGaveUp(h.peek(0)), true);
      assert.equal(asked(), 6, "six in all");
      await act(async () => h.peek(0).refresh({ cancel: true }));
      await flush();
      assert.equal(asked(), 7);
      assert.equal(h.peek(0).error?.waitMs, 1_000, "Retry starts the waits over");
    });
  }
});

test("the first ticket may close: the other goes on where the question was", async (t) => {
  const h = await harness(t);
  t.mock.method(Math, "random", () => 0);
  t.after(() => h.close());
  const props = { request: sell("1000"), viewer: "kai", now: true };
  h.answerAtOnce(full());
  await h.show({ ...props, tickets: [{}, {}] });
  await h.advance(3_000);
  assert.equal(h.asked.length, 3);
  await h.show({ ...props, tickets: [null, {}] });
  assert.equal(h.peek(1).error?.waitMs, 4_000);
  await h.advance(600_000);
  assert.equal(h.asked.length, 6);
  assert.equal(quoteGaveUp(h.peek(1)), true);
  await h.show({ ...props, tickets: [null, null] });
  await h.show({ ...props, tickets: [{}, null] });
  assert.equal(h.asked.length, 7, "nobody asked it any more, so it starts over");
  assert.equal(h.peek(0).error?.waitMs, 1_000);
});

test("a ticket whose timer runs after the other's answer came leaves it at that answer", async (t) => {
  const h = await harness(t);
  t.mock.method(Math, "random", () => 0);
  t.after(() => h.close());
  h.answerAtOnce(full());
  await h.show({ request: sell("1000"), viewer: "kai", now: true, tickets: 2 });
  for (const [at, wait] of [1_000, 2_000, 4_000, 8_000, 15_000].entries()) {
    assert.equal(h.asked.length, at + 1, "one question for both");
    for (const ticket of [0, 1]) assert.equal(h.peek(ticket).error?.waitMs, wait);
    await h.advance(wait, { apart: true });
  }
  for (const ticket of [0, 1]) assert.equal(quoteGaveUp(h.peek(ticket)), true);
  await h.advance(600_000, { apart: true });
  assert.equal(h.asked.length, 6);
});

test("the price of another amount doesn't come back while a question that failed is asked again", async (t) => {
  const h = await harness(t);
  t.mock.method(Math, "random", () => 0);
  t.after(() => h.close());
  await h.show({ request: sell("1000"), viewer: "kai", now: true });
  await h.answer(false);
  await h.show({ request: sell("2000"), viewer: "kai", now: true });
  assert.ok(h.peek().shown, "it stays, faint, while the new amount is asked for the first time");
  for (const wait of [1_000, 2_000, 4_000, 8_000, 15_000]) {
    await h.refuse(full());
    await h.advance(wait);
    assert.equal(h.peek().loading, true);
    assert.equal(h.peek().shown, null, `after ${wait} ms`);
  }
  await h.refuse(full());
  assert.equal(quoteGaveUp(h.peek()), true);
  await act(async () => h.peek().refresh({ cancel: true }));
  await flush();
  assert.equal(h.peek().loading, true);
  assert.equal(h.peek().shown, null, "while Retry asks");
  await h.answer(false);
  assert.equal(h.peek().quote?.amount_in, "2000");
});
