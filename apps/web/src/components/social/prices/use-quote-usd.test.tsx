import assert from "node:assert/strict";
import test from "node:test";
import type { MarketStreamListener } from "#web/components/launchpad/market-stream-hub.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { CREATE_QUOTE_TYPE, CREATE_SUI_QUOTE_TYPE } from "@blast/core/web/contracts/create.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/web/contracts/portfolio.ts";
import type { SocialPriceHistory } from "@blast/core/web/contracts/prices.ts";

installTestDom();
const { act } = await import("react");
const { createRoot, hydrateRoot } = await import("react-dom/client");
const { renderToString } = await import("react-dom/server");
const { MarketStreamHub } = await import("#web/components/launchpad/market-stream-hub.ts");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { priceQuery } = await import("./price-client.ts");
const { useQuoteUsd, useQuoteUsdState } = await import("./use-quote-usd.ts");
const { CoinPriceCurrencyProvider, useCoinPriceCurrency } = await import("#web/components/launchpad/chart/CoinPriceCurrency.tsx");

function Rate({ id, coin = CREATE_SUI_QUOTE_TYPE }: Readonly<{ id: string; coin?: string }>) {
  return <output id={id}>{useQuoteUsd(coin, { live: true }) ?? "none"}</output>;
}

type Harness = Readonly<{
  listeners: MarketStreamListener[];
  stops: () => number;
  client: ReturnType<typeof createTestQueryClient>;
  container: HTMLElement;
  root: ReturnType<typeof createRoot>;
}>;

function harness(t: test.TestContext): Harness {
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  const listeners: MarketStreamListener[] = [];
  let stops = 0;
  t.mock.method(MarketStreamHub.prototype, "subscribe", ({ listener }: { listener: MarketStreamListener }) => {
    listeners.push(listener);
    return { state: () => "live", ready: () => true, stop: () => { stops += 1; } };
  });
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    if (original) Object.defineProperty(globalThis, "WebSocket", original);
    else Reflect.deleteProperty(globalThis, "WebSocket");
    client.clear();
  });
  return { listeners, stops: () => stops, client, container, root };
}

function seedRead(client: Harness["client"], coin: string, usd: string | null) {
  const { queryKey } = priceQuery({ kind: "coin", id: coin, window: "1h" });
  client.setQueryData<SocialPriceHistory | null>(queryKey, () => ({
    presale_id: null, coin_type: coin, tier: "5m", from_ms: 0, points: [],
    price_usd: usd, price_as_of_ms: Date.now(), price_24h_usd: null,
    change_24h_bps: null, day_open_usd: null, day_open_ms: null,
  }));
  return () => client.getQueryCache().find({ queryKey })!;
}

test("a quote rate that expires between the HTML and hydration refetches without a markup mismatch", async (t) => {
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => {}));
  seedRead(client, CREATE_SUI_QUOTE_TYPE, "2");
  const view = <QueryProvider client={client}><Rate id="sui" /></QueryProvider>;
  const container = document.createElement("div");
  container.innerHTML = renderToString(view);
  assert.equal(container.textContent, "2");

  const now = Date.now;
  t.mock.method(Date, "now", () => now() + PORTFOLIO_PRICE_MAX_AGE_MS + 1);
  const errors: unknown[] = [];
  const root = hydrateRoot(container, view, { onRecoverableError: (error) => errors.push(error) });
  try {
    await waitFor(() => container.textContent === "none", "the expired seed drops after hydration");
    assert.deepEqual(errors, []);
  } finally {
    await act(async () => root.unmount());
    client.clear();
  }
});

// This fails if each reader opens its own stream subscription, a reader leaving stops the others' rate, or the
// 60 s read keeps polling while the stream has a fresh rate.
test("two readers share one stream subscription, the last one out stops it, and the read rests on a streamed rate", async (t) => {
  const { listeners, stops, client, container, root } = harness(t);
  const query = seedRead(client, CREATE_SUI_QUOTE_TYPE, "2");
  const view = (ids: readonly string[]) => act(async () => root.render(
    <QueryProvider client={client}>{ids.map((id) => <Rate key={id} id={id} />)}</QueryProvider>,
  ));
  const rates = () => [...container.querySelectorAll("output")].map((each) => each.textContent);

  await view(["a", "b"]);
  assert.equal(listeners.length, 1, "one subscription for both readers");
  assert.deepEqual(rates(), ["2", "2"], "the 60 s read stands in before the stream's first price");
  assert.equal(query().isDisabled(), false);

  await act(async () => {
    listeners[0]!.state("live");
    listeners[0]!.prices?.({ checkpoint: 1, prices: [{ coin_type: CREATE_SUI_QUOTE_TYPE, usd_price: "3.42", as_of_ms: Date.now() }] });
  });
  await waitFor(() => rates().every((rate) => rate === "3.42"), "the streamed rate", 5_000);
  assert.equal(query().isDisabled(), true, "the read rests while the stream has a rate");

  await view(["a"]);
  assert.equal(stops(), 0, "a reader leaving keeps the other's subscription");
  await view([]);
  assert.equal(stops(), 1, "the last reader leaving stops it");
});

// This fails if a rate is dated by another one's time, or an unchanged price published again keeps its old date.
test("a rate carries the time it was published, from the stream and from the read", async (t) => {
  const { listeners, client, container, root } = harness(t);
  const query = seedRead(client, CREATE_SUI_QUOTE_TYPE, "2");
  const readAt = (query().state.data as SocialPriceHistory).price_as_of_ms;
  const Dated = () => { const { rate, rateAsOf } = useQuoteUsdState(CREATE_SUI_QUOTE_TYPE, { live: true }); return <output>{rate} {rateAsOf}</output>; };
  const shown = () => container.querySelector("output")?.textContent;
  await act(async () => root.render(<QueryProvider client={client}><Dated /></QueryProvider>));
  assert.equal(shown(), `2 ${readAt}`);
  const at = Date.now();
  await act(async () => listeners[0]!.state("live"));
  const publish = (as_of_ms: number) => act(async () => {
    listeners[0]!.prices?.({ checkpoint: 1, prices: [{ coin_type: CREATE_SUI_QUOTE_TYPE, usd_price: "2.002", as_of_ms }] });
  });
  await publish(at - 2_000);
  await waitFor(() => shown() === `2.002 ${at - 2_000}`, "the streamed rate", 5_000);
  await publish(at - 1_000);
  await waitFor(() => shown() === `2.002 ${at - 1_000}`, "the same price, published again", 5_000);
});

// This fails if an expired streamed USDC rate drops to par while the read has a price, or the read stays off.
test("USDC on a live page reads before the stream, follows the stream, and returns to the read when the rate ages out", async (t) => {
  const { listeners, client, container, root } = harness(t);
  const query = seedRead(client, CREATE_QUOTE_TYPE, "0.999");
  const rate = () => container.querySelector("output")?.textContent;
  await act(async () => root.render(<QueryProvider client={client}><Rate id="usdc" coin={CREATE_QUOTE_TYPE} /></QueryProvider>));
  assert.equal(rate(), "0.999", "the read stands in before the stream's first price");

  await act(async () => {
    listeners[0]!.state("live");
    listeners[0]!.prices?.({ checkpoint: 1, prices: [{ coin_type: CREATE_QUOTE_TYPE, usd_price: "1.0002", as_of_ms: Date.now() - PORTFOLIO_PRICE_MAX_AGE_MS + 100 }] });
  });
  await waitFor(() => rate() === "1.0002", "the streamed rate", 5_000);
  assert.equal(query().isDisabled(), true, "the read rests while the stream has a fresh rate");

  await waitFor(() => rate() === "0.999", "the read after the streamed rate ages out", 5_000);
  assert.equal(query().isDisabled(), false, "the read runs once the stream has no fresh rate");
});

// This fails if an expired streamed SUI rate drops to no rate while the read has no price yet.
test("SUI on a live page keeps its last streamed rate when it ages out and the read has no price", async (t) => {
  const { listeners, client, container, root } = harness(t);
  t.mock.method(globalThis, "fetch", async () => { throw new Error("offline"); });
  const query = seedRead(client, CREATE_SUI_QUOTE_TYPE, null);
  const rate = () => container.querySelector("output")?.textContent;
  await act(async () => root.render(<QueryProvider client={client}><Rate id="sui" /></QueryProvider>));
  assert.equal(rate(), "none", "no rate before the stream's first price");

  await act(async () => {
    listeners[0]!.state("live");
    listeners[0]!.prices?.({ checkpoint: 1, prices: [{ coin_type: CREATE_SUI_QUOTE_TYPE, usd_price: "3.42", as_of_ms: Date.now() - PORTFOLIO_PRICE_MAX_AGE_MS + 100 }] });
  });
  await waitFor(() => rate() === "3.42", "the streamed rate", 5_000);
  await waitFor(() => query().isDisabled() === false, "the read runs once the streamed rate ages out", 5_000);
  assert.equal(rate(), "3.42", "the last streamed rate stands in");
});

function RateState() {
  const { rate, pending } = useQuoteUsdState(CREATE_SUI_QUOTE_TYPE, { live: true });
  return <output>{`${rate ?? "none"} ${pending ? "pending" : "settled"}`}</output>;
}

function PageUnit() {
  const page = useCoinPriceCurrency();
  return <data>{`${page?.unit} ${page?.pending ? "pending" : "settled"}${page?.late ? " late" : ""}`}</data>;
}

test("a removed quote clears the chart and preset rate through a missing read, then accepts an identical return", async t => {
  const { listeners, client, container, root } = harness(t);
  const coin = CREATE_SUI_QUOTE_TYPE;
  seedRead(client, coin, "2");
  const rate = () => container.querySelector("output")?.textContent;
  const unit = () => container.querySelector("data")?.textContent;
  await act(async () => root.render(<QueryProvider client={client}>
    <RateState />
    <CoinPriceCurrencyProvider quoteType={coin} quoteSymbol="SUI"><PageUnit /></CoinPriceCurrencyProvider>
  </QueryProvider>));
  const price = { coin_type: coin, usd_price: "3.42", as_of_ms: Date.now() - 150_000, fresh_until_ms: Date.now() + 1_000 };
  const publish = (checkpoint: number) => act(async () => {
    listeners[0]!.state("live");
    listeners[0]!.prices?.({ checkpoint, checkpoint_ms: price.fresh_until_ms, prices: [price] });
  });
  await publish(1);
  assert.equal(rate(), "3.42 settled");
  await act(async () => {
    listeners[0]!.state("recovering");
    listeners[0]!.prices?.({ checkpoint: 2, prices: [], removed: [coin] });
  });
  assert.equal(rate(), "none settled", "a cached read cannot revive a confirmed removal");
  await act(async () => listeners[0]!.prices?.({ checkpoint: 2, checkpoint_ms: Date.now(), prices: [], lapsed: [coin] }));
  assert.equal(rate(), "none settled", "nor can a connection lost after it");
  assert.equal(unit(), "SUI settled");
  await act(async () => { seedRead(client, coin, null); });
  assert.equal(rate(), "none settled", "no last-rate stand-in on an empty read");
  await publish(3);
  assert.equal(rate(), "3.42 settled");
  assert.equal(unit(), "USD settled");
});

test("a short drop keeps the streamed rate with no read of its own, and a lapsed rate hands over to the read", async (t) => {
  const { listeners, client, container, root } = harness(t);
  const query = seedRead(client, CREATE_SUI_QUOTE_TYPE, "2");
  const rate = () => container.querySelector("output")?.textContent;
  await act(async () => root.render(<QueryProvider client={client}><Rate id="sui" /></QueryProvider>));
  await act(async () => {
    listeners[0]!.state("live");
    listeners[0]!.prices?.({ checkpoint: 1, prices: [{ coin_type: CREATE_SUI_QUOTE_TYPE, usd_price: "3.42", as_of_ms: Date.now(), fresh_until_ms: Date.now() + 60_000 }] });
  });
  await act(async () => listeners[0]!.state("reconnecting"));
  assert.equal(rate(), "3.42");
  assert.equal(query().isDisabled(), true, "10,000 tabs do not all read when one gateway restarts");
  await act(async () => listeners[0]!.prices?.({ checkpoint: 1, checkpoint_ms: Date.now(), prices: [], lapsed: [CREATE_SUI_QUOTE_TYPE] }));
  assert.equal(rate(), "2");
  assert.equal(query().isDisabled(), false);
});

// This fails if a drop past the stream's own limit takes the page out of its dollar view while the read is out of
// reach too, if that rate passes for a current one (the page must mark it and price no order with it), or if it
// outlives the app's limit for a price.
test("a lapsed rate with no read stands in, marked late, until it is too old to show", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  const { listeners, client, container, root } = harness(t);
  t.mock.method(globalThis, "fetch", () => Promise.reject(new TypeError("Failed to fetch")));
  const unit = () => container.querySelector("data")?.textContent;
  await act(async () => root.render(<QueryProvider client={client}>
    <CoinPriceCurrencyProvider quoteType={CREATE_SUI_QUOTE_TYPE} quoteSymbol="SUI"><PageUnit /></CoinPriceCurrencyProvider>
  </QueryProvider>));
  await act(async () => {
    listeners[0]!.state("live");
    listeners[0]!.prices?.({ checkpoint: 1, checkpoint_ms: 1_000_000, prices: [{ coin_type: CREATE_SUI_QUOTE_TYPE, usd_price: "3.42", as_of_ms: 1_000_000, fresh_until_ms: 1_060_000 }] });
    listeners[0]!.state("reconnecting");
    t.mock.timers.tick(30_000);
    listeners[0]!.prices?.({ checkpoint: 1, checkpoint_ms: 1_000_000, prices: [], lapsed: [CREATE_SUI_QUOTE_TYPE] });
  });
  assert.equal(unit(), "USD settled late");
  await act(async () => t.mock.timers.tick(PORTFOLIO_PRICE_MAX_AGE_MS - 30_000 - 1));
  assert.equal(unit(), "USD settled late");
  await act(async () => t.mock.timers.tick(1));
  assert.equal(unit(), "SUI settled");
});

// This fails if a rate with no deadline of its own is gone, or passes for a current one, when a hidden tab returns.
test("a rate that ages out on a hidden tab waits for its return, marked late, then ends", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  const { listeners, client, container, root } = harness(t);
  t.mock.method(globalThis, "fetch", () => Promise.reject(new TypeError("Failed to fetch")));
  const unit = () => container.querySelector("data")?.textContent;
  let visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  t.after(() => { Reflect.deleteProperty(document, "visibilityState"); });
  await act(async () => root.render(<QueryProvider client={client}>
    <CoinPriceCurrencyProvider quoteType={CREATE_SUI_QUOTE_TYPE} quoteSymbol="SUI"><PageUnit /></CoinPriceCurrencyProvider>
  </QueryProvider>));
  await act(async () => {
    listeners[0]!.state("live");
    listeners[0]!.prices?.({ checkpoint: 1, prices: [{ coin_type: CREATE_SUI_QUOTE_TYPE, usd_price: "3.42", as_of_ms: 1_000_000 }] });
    visibility = "hidden";
    listeners[0]!.state("paused");
  });
  await act(async () => t.mock.timers.tick(20_000));
  assert.equal(unit(), "USD settled late", "a short hide");
  const see = (state: string) => act(async () => { visibility = state; document.dispatchEvent(new window.Event("visibilitychange")); });
  for (let minute = 0; minute < 10; minute += 1) await act(async () => t.mock.timers.tick(30_000));
  await act(async () => t.mock.timers.tick(29_000));
  await see("visible");
  await act(async () => listeners[0]!.state("connecting"));
  await act(async () => t.mock.timers.tick(29_000));
  assert.equal(unit(), "USD settled late");
  await see("hidden");
  await act(async () => t.mock.timers.tick(500));
  await see("visible");
  await act(async () => t.mock.timers.tick(29_999));
  assert.equal(unit(), "USD settled late", "its whole time from each return, also one before its last deadline");
  await act(async () => t.mock.timers.tick(1));
  assert.equal(unit(), "SUI settled");
});

// This fails if the rate from before a hide passes for a current one until the stream answers: an order could use it.
test("a rate kept over a hide is late until the stream answers again", async (t) => {
  const { listeners, client, container, root } = harness(t);
  t.mock.method(globalThis, "fetch", () => Promise.reject(new TypeError("Failed to fetch")));
  const unit = () => container.querySelector("data")?.textContent;
  await act(async () => root.render(<QueryProvider client={client}>
    <CoinPriceCurrencyProvider quoteType={CREATE_SUI_QUOTE_TYPE} quoteSymbol="SUI"><PageUnit /></CoinPriceCurrencyProvider>
  </QueryProvider>));
  const price = () => ({ checkpoint: 1, checkpoint_ms: Date.now(), prices: [{ coin_type: CREATE_SUI_QUOTE_TYPE, usd_price: "3.42", as_of_ms: Date.now(), fresh_until_ms: Date.now() + 60_000 }] });
  await act(async () => { listeners[0]!.prices?.(price()); listeners[0]!.state("live"); });
  assert.equal(unit(), "USD settled");
  await act(async () => listeners[0]!.state("reconnecting"));
  assert.equal(unit(), "USD settled", "a short drop in view is not late");
  await act(async () => { listeners[0]!.state("paused"); listeners[0]!.state("connecting"); });
  assert.equal(unit(), "USD settled late");
  await act(async () => listeners[0]!.prices?.(price()));
  assert.equal(unit(), "USD settled");
  await act(async () => { listeners[0]!.state("paused"); listeners[0]!.state("connecting"); listeners[0]!.state("live"); });
  assert.equal(unit(), "USD settled");
});

// This fails if a screen that opens while the tab reconnects takes the lost socket's price for a current one.
test("a reader that opens mid-reconnect marks the last socket's price late", async (t) => {
  const { StreamPrices } = await import("#web/components/launchpad/stream-prices.ts");
  const { listeners, client, container, root } = harness(t);
  t.mock.method(globalThis, "fetch", () => Promise.reject(new TypeError("Failed to fetch")));
  const now = Date.now();
  const frame = { checkpoint: 1, checkpoint_ms: now, prices: [{ coin_type: CREATE_SUI_QUOTE_TYPE, usd_price: "3.42", as_of_ms: now, fresh_until_ms: now + 60_000 }] };
  const prices = new StreamPrices();
  prices.receive(frame, new Set([CREATE_SUI_QUOTE_TYPE]), now);
  assert.equal(prices.replay(CREATE_SUI_QUOTE_TYPE)?.carried, undefined, "this socket's own price is current");
  prices.carry(now);
  await act(async () => root.render(<QueryProvider client={client}>
    <CoinPriceCurrencyProvider quoteType={CREATE_SUI_QUOTE_TYPE} quoteSymbol="SUI"><PageUnit /></CoinPriceCurrencyProvider>
  </QueryProvider>));
  const unit = () => container.querySelector("data")?.textContent;
  await act(async () => listeners[0]!.prices?.(prices.replay(CREATE_SUI_QUOTE_TYPE)!));
  assert.equal(unit(), "USD settled late");
  await act(async () => listeners[0]!.prices?.(frame));
  assert.equal(unit(), "USD settled");
});

// This fails if a tab shown after a long time away drops its dollar figures, or takes the old rate for a current one.
test("a rate that lapses on a tab shown after hours away stands in for 30 seconds, marked late", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  const { listeners, client, container, root } = harness(t);
  t.mock.method(globalThis, "fetch", () => Promise.reject(new TypeError("Failed to fetch")));
  const unit = () => container.querySelector("data")?.textContent;
  await act(async () => root.render(<QueryProvider client={client}>
    <CoinPriceCurrencyProvider quoteType={CREATE_SUI_QUOTE_TYPE} quoteSymbol="SUI"><PageUnit /></CoinPriceCurrencyProvider>
  </QueryProvider>));
  await act(async () => {
    listeners[0]!.state("live");
    listeners[0]!.prices?.({ checkpoint: 1, checkpoint_ms: 1_000_000, prices: [{ coin_type: CREATE_SUI_QUOTE_TYPE, usd_price: "3.42", as_of_ms: 1_000_000, fresh_until_ms: 1_060_000 }] });
    listeners[0]!.state("paused");
  });
  t.mock.timers.setTime(1_000_000 + 8 * 3_600_000);
  await act(async () => listeners[0]!.prices?.({ checkpoint: 1, checkpoint_ms: 1_000_000, prices: [], lapsed: [CREATE_SUI_QUOTE_TYPE] }));
  assert.equal(unit(), "USD settled late");
  await act(async () => t.mock.timers.tick(29_999));
  assert.equal(unit(), "USD settled late");
  await act(async () => t.mock.timers.tick(1));
  assert.equal(unit(), "SUI settled");
});

// This fails if a page shows its quote coin before the first rate read answers (the SUI-then-USD flip),
// if a failed read leaves the page pending instead of falling back to the quote coin, or if a later poll
// takes that page back to USD.
test("the rate is pending until the first read answers, and a failed read ends it with no rate", async (t) => {
  const { client, container, root } = harness(t);
  let fail: (error: Error) => void = () => {};
  const reads = t.mock.method(globalThis, "fetch", () => new Promise((_, reject) => { fail = reject; }));
  const shown = () => container.querySelector("output")?.textContent;
  const unit = () => container.querySelector("data")?.textContent;
  await act(async () => root.render(<QueryProvider client={client}>
    <RateState />
    <CoinPriceCurrencyProvider quoteType={CREATE_SUI_QUOTE_TYPE} quoteSymbol="SUI"><PageUnit /></CoinPriceCurrencyProvider>
  </QueryProvider>));
  assert.equal(shown(), "none pending", "the first read is out");
  assert.equal(unit(), "USD pending", "the page holds its dollar view, never the quote coin first");

  // The price client batches its reads a tick before it fetches: fail the read only once it is out.
  await waitFor(() => reads.mock.callCount() > 0, "the first read is out", 5_000);
  assert.equal(shown(), "none pending", "still pending once the read is out");
  assert.equal(unit(), "USD pending", "still the dollar view once the read is out");
  await act(async () => fail(new Error("offline")));
  await waitFor(() => shown() === "none settled", "the failed read ends the pending state", 5_000);
  assert.equal(unit(), "SUI settled", "with no rate the page falls back to the quote coin");

  // A later poll is not the mount's read: the page stays on the quote coin while it runs.
  const { queryKey } = priceQuery({ kind: "coin", id: CREATE_SUI_QUOTE_TYPE, window: "1h" });
  const first = reads.mock.callCount();
  const poll = client.refetchQueries({ queryKey }).catch(() => {});
  await waitFor(() => reads.mock.callCount() > first, "the poll is out", 5_000);
  assert.equal(shown(), "none settled");
  assert.equal(unit(), "SUI settled", "a poll never takes the page back to USD");
  await act(async () => { fail(new Error("offline")); await poll; });
  assert.equal(unit(), "SUI settled");
});

// This fails if a stale cached rate shows the quote coin while its refetch is out, then flips to dollars.
test("a stale cached rate is pending while its refetch is out", async (t) => {
  const { client, container, root } = harness(t);
  let answer: (response: Response) => void = () => {};
  const reads = t.mock.method(globalThis, "fetch", () => new Promise((resolve) => { answer = resolve; }));
  const { queryKey } = priceQuery({ kind: "coin", id: CREATE_SUI_QUOTE_TYPE, window: "1h" });
  client.setQueryData<SocialPriceHistory | null>(queryKey, () => ({
    presale_id: null, coin_type: CREATE_SUI_QUOTE_TYPE, tier: "5m", from_ms: 0, points: [],
    price_usd: "2", price_as_of_ms: Date.now() - 2 * PORTFOLIO_PRICE_MAX_AGE_MS, price_24h_usd: null,
    change_24h_bps: null, day_open_usd: null, day_open_ms: null,
  }));
  const shown = () => container.querySelector("output")?.textContent;
  await act(async () => root.render(<QueryProvider client={client}><RateState /></QueryProvider>));
  assert.equal(shown(), "none pending", "the stale price is no rate, and its refetch is out");
  // The price client batches its reads a tick before it fetches: answer the refetch only once it is out.
  await waitFor(() => reads.mock.callCount() > 0, "the refetch is out", 5_000);
  assert.equal(shown(), "none pending", "still pending once the refetch is out");
  await act(async () => answer(new Response("{}", { status: 500 })));
  await waitFor(() => shown() === "none settled", "the failed refetch ends the pending state", 5_000);
});

// This fails if a page that opened on a fresh cached rate, then fell back to the quote coin when that rate went
// stale, flips back to USD with a dash while the next poll is out.
test("a cached rate that goes stale falls back to the quote coin, and the next poll keeps it there", async (t) => {
  const { client, container, root } = harness(t);
  let fail: (error: Error) => void = () => {};
  const reads = t.mock.method(globalThis, "fetch", () => new Promise((_, reject) => { fail = reject; }));
  const { queryKey } = priceQuery({ kind: "coin", id: CREATE_SUI_QUOTE_TYPE, window: "1h" });
  client.setQueryData<SocialPriceHistory | null>(queryKey, () => ({
    presale_id: null, coin_type: CREATE_SUI_QUOTE_TYPE, tier: "5m", from_ms: 0, points: [],
    price_usd: "2", price_as_of_ms: Date.now(), price_24h_usd: null,
    change_24h_bps: null, day_open_usd: null, day_open_ms: null,
  }));
  const shown = () => container.querySelector("output")?.textContent;
  const unit = () => container.querySelector("data")?.textContent;
  await act(async () => root.render(<QueryProvider client={client}>
    <RateState />
    <CoinPriceCurrencyProvider quoteType={CREATE_SUI_QUOTE_TYPE} quoteSymbol="SUI"><PageUnit /></CoinPriceCurrencyProvider>
  </QueryProvider>));
  assert.equal(shown(), "2 settled", "the cached rate is fresh at mount, so nothing is read");
  assert.equal(unit(), "USD settled");
  assert.equal(reads.mock.callCount(), 0);

  // The cached rate ages out (marked stale here with no read, as its freshness limit does in a tab).
  await act(async () => client.invalidateQueries({ queryKey, refetchType: "none" }));
  await waitFor(() => shown() === "none settled", "the stale price is no rate", 5_000);
  assert.equal(unit(), "SUI settled", "with no rate the page falls back to the quote coin");

  const poll = client.refetchQueries({ queryKey }).catch(() => {});
  await waitFor(() => reads.mock.callCount() > 0, "the poll is out", 5_000);
  assert.equal(shown(), "none settled", "a poll is not the mount's read");
  assert.equal(unit(), "SUI settled", "the poll never takes the page back to USD");
  await act(async () => { fail(new Error("offline")); await poll; });
  assert.equal(unit(), "SUI settled");
});
