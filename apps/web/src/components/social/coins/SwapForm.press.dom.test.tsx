import assert from "node:assert/strict";
import test from "node:test";

import { randomFrom } from "../../../../test/fixtures/random.ts";
import { installTestDom, setInputValue, testEvent } from "../../../../test/fixtures/social/test-dom.ts";
import { DEFAULT_SWAP_MODE, FIXTURE_COINS } from "../../../../test/fixtures/social/coins/coins-fixture-model.ts";
import { fixtureQuote } from "../../../../test/fixtures/social/coins/swap-fixture.ts";
import type { TradeAsk, TradeOutcome } from "./SwapForm";
import type { TradeSettlement } from "../trade/trade-kit.ts";
import type { TradeAmount } from "../trade/trade-ticket.ts";

installTestDom();
const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { LaunchpadSignerProvider } = await import("#web/components/launchpad/transaction/LaunchpadSignerProvider.tsx");
const { publishMarket } = await import("#web/components/launchpad/trade/orders/order-store.ts");
const { typedAmount } = await import("../trade/trade-ticket.ts");
const { maxFeeText } = await import("../trade/trade-settlement.ts");
const { SocialViewerProvider } = await import("../SignInGate");
const { SwapForm } = await import("./SwapForm");

const usd = FIXTURE_COINS[0]!;
const coin = FIXTURE_COINS[2]!;

/** A pooled coin's page with time under the test's control, and a wallet that answers when the test says so. */
async function openPage(t: test.TestContext, { price = () => 100n, quoted = async () => {}, trade }: Readonly<{ price?: () => bigint; /** When a quote is answered. */ quoted?: () => Promise<void>; trade: (ask: TradeAsk) => Promise<TradeOutcome> }>) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_791_000_000_000 });
  publishMarket(coin.coinType, { observed: 1, poolKey: "cetus:0x9", cap: 1_600_000, quotePerToken: 0.002, quoteUsd: 1, quote: usd });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const client = createTestQueryClient();
  let quotes = 0;
  let mounted = true;
  function Page({ active }: Readonly<{ active: boolean }>) {
    const [field, setField] = useState<TradeAmount>(() => typedAmount("10", usd.decimals));
    return <SwapForm active={active} persistent focus={coin.key} inCoin={usd} outCoin={coin} field={field} onField={setField}
      detail onDetail={() => undefined} onFlip={() => undefined} onPick={() => undefined} hidden={false} walletFee="sponsored"
      trading={{ signedIn: true, onSignIn: () => undefined, listCoins: async () => [], trade,
        requestQuote: async (body) => {
          const quote = fixtureQuote(body, FIXTURE_COINS, DEFAULT_SWAP_MODE, Date.now());
          await quoted();
          const part = price();
          const scaled = (atoms: string | null) => atoms && String(BigInt(atoms) * part / 100n);
          return { status: "ok", httpStatus: 200, body: { ...quote, quote_id: `quote-${quotes += 1}`, amount_out: scaled(quote.amount_out), min_out: scaled(quote.min_out) } };
        } }} />;
  }
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) await act(async () => {
      t.mock.timers.tick(1);
      await new Promise<void>((resolve) => setImmediate(resolve));
    });
  };
  const show = async (active: boolean) => {
    await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn getAccessToken={async () => null}>
      <LaunchpadSignerProvider kinds={["wallet", "privy"]} renderBridge={() => undefined}><Page active={active} /></LaunchpadSignerProvider>
    </SocialViewerProvider>)));
    await settle();
  };
  const button = () => container.querySelector<HTMLButtonElement>("[data-trade]")!;
  const row = (label: string) => [...container.querySelectorAll("dt")].find((name) => name.textContent!.startsWith(label))?.nextElementSibling ?? null;
  const page = {
    show,
    label: () => button().textContent!,
    off: () => button().getAttribute("aria-disabled") === "true" || button().disabled,
    amount: () => container.querySelector<HTMLInputElement>("[data-coin-focus]")!,
    text: () => container.textContent!,
    fee: () => row("Network fee")?.textContent ?? "",
    minimum: () => row("You get at least")?.textContent ?? "",
    market: () => container.querySelector("[data-order-mode]") === null,
    async press() {
      await act(async () => button().click());
      await settle();
    },
    async type(value: string) {
      const input = page.amount();
      if (input.disabled) return;
      await act(async () => { setInputValue(input, value); input.dispatchEvent(testEvent("input")); });
      await page.wait(350);
    },
    async wait(ms: number) {
      await act(async () => t.mock.timers.tick(ms));
      await settle();
    },
    async choose(name: string) {
      await act(async () => container.querySelector<HTMLElement>(`[role="tab"]:is([aria-label^="${name}"], [id$="-tab-${name}"])`)!.click());
      await settle();
    },
    async look() {
      await act(async () => window.dispatchEvent(testEvent("focus")));
      await settle();
    },
    async close() {
      if (!mounted) return;
      mounted = false;
      await act(async () => root.unmount());
      client.clear();
      container.remove();
      publishMarket(coin.coinType, null);
      t.mock.timers.reset();
    },
  };
  t.after(() => page.close());
  await show(true);
  await page.wait(350);
  return page;
}

const never = async () => "pending" as const;
const held = () => Promise.withResolvers<TradeOutcome>();

test("a trade that may still go through holds the form for its own result, then the next press only asks", async (t) => {
  const asks: TradeAsk[] = [];
  const page = await openPage(t, { trade: async (ask) => { asks.push(ask); return { status: "pending", recheck: never }; } });
  await page.press();
  assert.deepEqual([asks.length, page.label(), page.off(), page.amount().disabled], [1, "Checking your last buy", true, true]);
  await page.press();
  await page.wait(29_000);
  assert.deepEqual([asks.length, page.label()], [1, "Checking your last buy"]);
  await page.wait(2_000);
  assert.deepEqual([page.off(), page.amount().disabled, page.amount().value], [false, false, "10"], "nobody is locked out");
  assert.match(page.text(), /Your last buy may still go through/);
  await page.press();
  assert.deepEqual([asks.length, page.label()], [1, "You may buy twice. Confirm buy"]);
  await page.type("20");
  await page.press();
  assert.equal(asks.length, 1, "another trade is another question");
  await page.press();
  assert.equal(asks.length, 2);
  assert.notEqual(asks[0]!.idempotencyKey, asks[1]!.idempotencyKey);
});

for (const how of ["confirmed", "failed"] as const) test(`its own result frees the form at once: ${how}`, async (t) => {
  let now: "pending" | "confirmed" | "failed" = "pending";
  let trades = 0;
  const page = await openPage(t, { trade: async () => { trades += 1; return { status: "pending", recheck: async () => now }; } });
  await page.press();
  now = how;
  await page.look();
  assert.deepEqual([page.amount().disabled, page.amount().value], [false, ""]);
  assert.equal(/Swap failed on Sui/.test(page.text()), how === "failed");
  await page.type("10");
  await page.press();
  assert.equal(trades, 2, "there is nothing left to ask");
});

for (const [change, edit] of [
  ["10 to 10.0", async (page) => page.type("10.0")],
  ["leaving Market", async (page) => { await page.choose("Limit"); await page.choose("Market"); }],
  ["closing the form", async (page) => { await page.show(false); await page.show(true); await page.wait(350); }],
] as const satisfies readonly (readonly [string, (page: Awaited<ReturnType<typeof openPage>>) => Promise<void>])[]) {
  test(`a fee said yes to goes with its trade while the changed price waits for an answer: ${change}`, async (t) => {
    const asks: TradeAsk[] = [];
    let part = 100n;
    const page = await openPage(t, { price: () => part, trade: async (ask) => { asks.push(ask); return { status: "fee_required", feeMist: "2350349" }; } });
    await page.press();
    assert.equal(page.fee(), maxFeeText("2820419"));
    part = 90n;
    await page.press();
    assert.deepEqual([asks.length, page.label(), page.fee()], [1, "Price changed. Confirm buy", maxFeeText("2820419")], "the fee stays in sight while it is part of the trade");
    part = 100n;
    await edit(page);
    assert.equal(page.fee(), "Paid by Blast");
    await page.press();
    assert.deepEqual(asks.map(({ maxFeeMist }) => maxFeeMist), [null, null], "the wallet pays nothing that is not on screen");
    await page.press();
    assert.equal(asks[2]!.maxFeeMist, "2820419");
  });
}

test("a press that still waits for its price is dropped by leaving Market", async (t) => {
  let trades = 0;
  let answered = Promise.withResolvers<void>();
  answered.resolve();
  const page = await openPage(t, { quoted: () => answered.promise, trade: async () => { trades += 1; return { status: "traded" }; } });
  answered = Promise.withResolvers();
  await page.press();
  assert.equal(page.label(), "Buying…");
  await page.choose("Limit");
  answered.resolve();
  await page.wait(1_000);
  await page.choose("Market");
  assert.deepEqual([trades, page.off()], [0, false]);
  await page.press();
  assert.equal(trades, 1);
});

for (const code of ["quote_expired", "price_moved", "execution_failed"]) test(`a trade that ended with ${code} can be pressed again at once, and is not a second one`, async (t) => {
  let trades = 0;
  const page = await openPage(t, { trade: async () => { trades += 1; return { status: "failed", code, message: "Nothing was sent." }; } });
  await page.press();
  await page.wait(350);
  assert.deepEqual([page.off(), page.amount().disabled], [false, false]);
  assert.match(page.text(), /Nothing was sent/);
  await page.press();
  assert.equal(trades, 2);
});

test("a fee question that comes back to a closed form is asked anew, and not left waiting", async (t) => {
  const asks: TradeAsk[] = [];
  const answer = held();
  const page = await openPage(t, { trade: async (ask) => { asks.push(ask); return asks.length === 1 ? answer.promise : { status: "failed", code: "rejected", message: "No trade was made." }; } });
  await page.press();
  await page.show(false);
  answer.resolve({ status: "fee_required", feeMist: "2350349" });
  await page.show(true);
  await page.wait(350);
  assert.deepEqual([page.fee(), /Press again to pay/.test(page.text())], ["Paid by Blast", false]);
  await page.press();
  assert.deepEqual(asks.map(({ maxFeeMist }) => maxFeeMist), [null, null]);
});

type Sent = { now: TradeSettlement };
const ANSWERS = ["fee", "fee", "fee", "refused", "expired", "moved", "broken", "traded", "undecided", "undecided"] as const;

function outcomeOf(how: Exclude<typeof ANSWERS[number], "broken">, feeMist: string, sent: () => () => Promise<TradeSettlement>): TradeOutcome {
  if (how === "fee") return { status: "fee_required", feeMist };
  if (how === "traded") return { status: "traded" };
  if (how === "undecided") return { status: "pending", recheck: sent() };
  return { status: "failed", message: "Nothing was sent.", code: { refused: "rejected", expired: "quote_expired", moved: "price_moved" }[how] };
}

type Screen = Readonly<{ label: string; fee: string; minimum: number; amount: number }>;

/** What is signed is what the trader pressed on, and what is on screen. */
function checkSigned(ask: TradeAsk, pressed: Screen, now: Screen, told: (why: string) => string) {
  assert.deepEqual([pressed.amount, now.amount], [now.amount, Number(ask.quote.amount_in) / 10 ** usd.decimals], told("not the amount on screen"));
  const fee = ask.maxFeeMist === null ? "Paid by Blast" : maxFeeText(ask.maxFeeMist);
  assert.deepEqual([pressed.fee, now.fee], [fee, fee], told("not the fee on screen"));
  assert.ok(Number(ask.quote.min_out) / 10 ** coin.decimals >= pressed.minimum, told("less than the press showed"));
}

const figure = (text: string) => Number(text.replace(/[^\d.]/g, ""));

const nothingSeen = { sent: 0, fees: 0, repeats: 0, moved: 0, late: 0 };

/** One trader's afternoon on the page, repeatable by its number. */
async function randomRun(t: test.TestContext, run: number, seen: typeof nothingSeen) {
  const random = randomFrom(run);
  const trail: string[] = [];
  const told = (why: string) => `${why}. Run ${run}: ${trail.join(", ")}`;
  /** What the world knows: the trade that is signed or sent now, and those that may still go through. */
  let running: ReturnType<typeof held> | null = null;
  const open = new Set<Sent>();
  const screen = (): Screen => ({ label: page.label(), fee: page.fee(), minimum: figure(page.minimum()), amount: figure(page.amount().value) });
  let pressed: Screen = { label: "", fee: "", minimum: 0, amount: 0 };
  const page = await openPage(t, {
    price: () => BigInt(random.pick([100, 100, 100, 99, 101])),
    trade: (ask) => {
      assert.equal(running, null, told("a second trade beside one that is signed or sent"));
      assert.ok(open.size === 0 || /twice/.test(pressed.label), told("a second trade nobody was asked about"));
      checkSigned(ask, pressed, screen(), told);
      assert.ok(page.market(), told("sent from another order type"));
      seen.sent += 1;
      seen.fees += ask.maxFeeMist === null ? 0 : 1;
      seen.repeats += open.size > 0 ? 1 : 0;
      seen.moved += /Price changed/.test(pressed.label) ? 1 : 0;
      trail.push("SENT");
      running = held();
      return running.promise;
    },
  });
  const press = async () => {
    if (page.off()) return;
    pressed = screen();
    trail.push(`press "${pressed.label}"`);
    await page.press();
  };
  const answer = async () => {
    if (running === null) return;
    const { resolve, reject } = running;
    running = null;
    const how = random.pick(ANSWERS);
    trail.push(how);
    if (how === "broken") reject(new Error("no connection"));
    else resolve(outcomeOf(how, String(1_000_000 + random.below(9)), () => {
      const trade: Sent = { now: "pending" };
      open.add(trade);
      return async () => trade.now;
    }));
    await page.wait(350);
  };
  const settleOne = async () => {
    const trade = random.pick([...open]);
    if (!trade) return;
    open.delete(trade);
    trade.now = random.pick(["confirmed", "failed"]);
    trail.push(trade.now);
    await page.look();
  };
  const wait = async (ms: number) => { trail.push(`${ms} ms`); await page.wait(ms); };
  const steps = [
    press, press, press, press, press, press, answer, answer, answer, answer, answer, settleOne,
    async () => { const amount = random.pick(["10", "10.0", "20"]); trail.push(`type ${amount}`); await page.type(amount); },
    async () => {
      trail.push("Limit and back");
      await page.choose("Limit");
      if (running !== null) assert.ok(page.market(), told("left Market while its trade was signed or sent"));
      await page.choose("Market");
    },
    async () => { trail.push("close and open"); await page.show(false); await page.show(true); await page.wait(350); },
    () => wait(1_000), () => wait(21_000),
  ];
  for (let turn = 0; turn < 40; turn += 1) {
    const waits = running === null && page.amount().disabled;
    // A form that waits for a sent trade does little else, so half of those waits are cut short.
    if (waits && random.below(2) === 0) {
      await wait(31_000);
      seen.late += open.size > 0 ? 1 : 0;
    } else await random.pick(steps)();
  }
  // However it went, the next trade is a few presses away.
  if (running !== null) await answer();
  await page.wait(31_000);
  await page.type("20");
  const before = seen.sent;
  for (let tries = 0; tries < 5 && seen.sent === before; tries += 1) await press();
  assert.equal(seen.sent, before + 1, told("locked"));
  await page.close();
}

for (const part of [0, 1, 2, 3]) test(`random orders of presses, edits, order types, closing, refusals, expiry and late answers: one trade a press, and the one on screen (${part + 1} of 4)`, async (t) => {
  const seen = { ...nothingSeen };
  for (let run = part; run < 32; run += 4) await randomRun(t, run, seen);
  for (const [what, times] of Object.entries(seen)) assert.ok(times > 0, `${what}: never`);
  t.diagnostic(JSON.stringify(seen));
});
