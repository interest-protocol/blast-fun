import assert from "node:assert/strict";
import test from "node:test";

import { randomFrom } from "../../../../test/fixtures/random.ts";
import { installTestDom, setInputValue, testEvent } from "../../../../test/fixtures/social/test-dom.ts";
import { DEFAULT_SWAP_MODE, FIXTURE_COINS } from "../../../../test/fixtures/social/coins/coins-fixture-model.ts";
import { fixtureQuote } from "../../../../test/fixtures/social/coins/swap-fixture.ts";
import type { TradeAsk, TradeOutcome } from "./SwapForm";
import type { TradeSettlement } from "../trade/trade-kit.ts";
import type { OpenTrade } from "#web/components/launchpad/trade/open-trade.ts";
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
const { saveSentTrade } = await import("../trade/sent-trades.ts");
const { SwapForm } = await import("./SwapForm");
const { dropOpenTrade, keepOpenTrade, leaveOpenTrade, lookForOpenTrades, refuseRepeat } = await import("#web/components/launchpad/trade/open-trade.ts");

const usd = FIXTURE_COINS[0]!;
const coin = FIXTURE_COINS[2]!;
const place = { coin: coin.coinType, address: `0x${"5e11".padStart(64, "0")}` };
const RECORD = `blast:open-trade:v1:${place.address}:`;

/** Sui, as the tests tell it: how each sent trade ended. */
const sui = new Map<string, TradeSettlement>();
let digests = 0;

/** One of this page's trades goes out, by its press (`trade-send.ts`). */
function goes({ idempotencyKey }: TradeAsk): string {
  const digest = `sent-${digests += 1}`;
  sui.set(digest, "pending");
  saveSentTrade(place.address, { digest, sentAt: Date.now(), sponsored: false, objects: [], coins: [{ side: "buy", coin: place.coin, symbol: coin.symbol, amount: "10 USDC" }] }, idempotencyKey);
  return digest;
}

/** One of this page's trades was sent, and nobody can say yet how it ended (`trade-send.ts`). */
function undecided(side: "buy" | "sell" = "buy"): TradeOutcome & Readonly<{ status: "pending"; digest: string }> {
  const digest = `sent-${digests += 1}`;
  sui.set(digest, "pending");
  keepOpenTrade(place, { digest, side, sponsored: false, tapped: true });
  leaveOpenTrade(digest);
  return { status: "pending", digest };
}

/** Another tab sends one, or finds out how one ended: this tab reads it in the browser's record. */
function elsewhere(change: (trades: readonly OpenTrade[]) => readonly OpenTrade[]) {
  const key = Object.keys(window.localStorage).find((name) => name.startsWith(RECORD)) ?? RECORD + coin.coinType;
  window.localStorage.setItem(key, JSON.stringify(change(JSON.parse(window.localStorage.getItem(key) ?? "[]"))));
  window.dispatchEvent(testEvent("storage"));
}

/** A pooled coin's page with time under the test's control, and a wallet that answers when the test says so. */
async function openPage(t: test.TestContext, { price = () => 100n, quoted = async () => {}, full = () => false, trade, pair = { inCoin: usd, outCoin: coin, focus: coin.key } }: Readonly<{ pair?: Readonly<{ inCoin: typeof usd; outCoin: typeof usd; focus: string }>;  price?: () => bigint; /** When a quote is answered. */ quoted?: () => Promise<void>; /** Blast has no place for a quote. */ full?: () => boolean; trade: (ask: TradeAsk) => Promise<TradeOutcome> }>) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_791_000_000_000 });
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => Response.json({ address: place.address, coin_type: new URL(String(input), "https://blast.test").searchParams.get("balance_coin"), atoms: "900000000000", as_of_ms: Date.now() }));
  publishMarket(coin.coinType, { observed: 1, poolKey: "cetus:0x9", cap: 1_600_000, quotePerToken: 0.002, quoteUsd: 1, quote: usd });
  const container = document.createElement("div");
  document.body.appendChild(container);
  let root = createRoot(container);
  const client = createTestQueryClient();
  let quotes = 0;
  let mounted = true;
  function Page({ active }: Readonly<{ active: boolean }>) {
    const [field, setField] = useState<TradeAmount>(() => typedAmount("10", usd.decimals));
    return <SwapForm active={active} persistent {...pair} field={field} onField={setField}
      detail onDetail={() => undefined} onFlip={() => undefined} onPick={() => undefined} hidden={false} walletFee="sponsored"
      trading={{ signedIn: true, walletAddress: place.address, onSignIn: () => undefined, listCoins: async () => [], trade,
        look: (where) => lookForOpenTrades(where, async ({ digest }) => sui.get(digest) ?? "pending", () => mounted, () => {}),
        requestQuote: async (body) => {
          if (full()) return { status: "refused", code: "busy", httpStatus: 503, retryAfterSeconds: 1 };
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
    alert: () => container.querySelector('[role="alert"]')?.textContent ?? "",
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
    /** The page is loaded again: what the form knew is gone, and what the browser kept is not. */
    async reload() {
      await act(async () => root.unmount());
      root = createRoot(container);
      await show(true);
      await page.wait(350);
    },
    async close() {
      if (!mounted) return;
      mounted = false;
      await act(async () => root.unmount());
      client.clear();
      container.remove();
      publishMarket(coin.coinType, null);
      t.mock.timers.reset();
      window.localStorage.clear();
    },
  };
  t.after(() => page.close());
  await show(true);
  await page.wait(350);
  return page;
}

const held = () => Promise.withResolvers<TradeOutcome>();

test("a trade that may still go through holds the form for its own result, then the next press only asks", async (t) => {
  const asks: TradeAsk[] = [];
  const page = await openPage(t, { trade: async (ask) => { asks.push(ask); return undecided(); } });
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
  let digest = "";
  let trades = 0;
  const page = await openPage(t, { trade: async () => { trades += 1; const sent = undecided(); digest = sent.digest; return sent; } });
  await page.press();
  sui.set(digest, how);
  await page.wait(8_000);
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

test("a trade sent before a reload holds the form, and the next one is asked about first", async (t) => {
  const asks: TradeAsk[] = [];
  const page = await openPage(t, { trade: async (ask) => { asks.push(ask); return undecided(); } });
  await page.press();
  await page.reload();
  assert.deepEqual([page.label(), page.off()], ["Checking your last buy", true]);
  await page.wait(31_000);
  assert.match(page.text(), /Your last buy may still go through/);
  await page.reload();
  await page.press();
  assert.deepEqual([asks.length, page.label()], [1, "You may buy twice. Confirm buy"]);
  await page.press();
  assert.deepEqual([asks.length, asks[1]!.asked?.beside], [2, ["sent-" + (digests - 1)]], "it goes out with its answer");
});

test("a buy in another tab takes back a yes given here, and a press that still waits for its price", async (t) => {
  const asks: TradeAsk[] = [];
  let answered = Promise.withResolvers<void>();
  answered.resolve();
  const page = await openPage(t, { quoted: () => answered.promise, trade: async (ask) => { asks.push(ask); return { status: "traded" }; } });
  const other = (digest: string, ago: number): OpenTrade => ({ digest, side: "buy", atMs: Date.now() - ago, untilMs: Date.now() + 900_000 });
  answered = Promise.withResolvers();
  await page.press();
  assert.equal(page.label(), "Buying…");
  await act(async () => elsewhere(() => [other("tab-1", 0)]));
  await page.wait(1);
  assert.equal(page.label(), "Checking your last buy");
  answered.resolve();
  await page.wait(31_000);
  assert.deepEqual([asks.length, page.off()], [0, false], "the press is over");
  await page.press();
  assert.equal(page.label(), "You may buy twice. Confirm buy");
  await act(async () => elsewhere((trades) => [...trades, other("tab-2", 0)]));
  await page.wait(32_000);
  assert.doesNotMatch(page.label(), /twice/, "there are two of them now, and the yes was about one");
  await page.press();
  assert.equal(asks.length, 0);
  await act(async () => elsewhere(() => []));
  await page.wait(1);
  await page.press();
  assert.equal(asks.length, 1, "with none left there is nothing to ask");
});

const ANSWERS = ["fee", "fee", "fee", "refused", "expired", "moved", "broken", "traded", "undecided", "undecided", "lost"] as const;

function outcomeOf(how: Exclude<typeof ANSWERS[number], "broken" | "lost">, feeMist: string): TradeOutcome {
  if (how === "fee") return { status: "fee_required", feeMist };
  if (how === "traded") return { status: "traded" };
  if (how === "undecided") return undecided();
  return { status: "failed", message: "Nothing was sent.", code: { refused: "rejected", expired: "quote_expired", moved: "price_moved" }[how] };
}

type Screen = Readonly<{ label: string; fee: string; minimum: number; amount: number; open: readonly string[] }>;

/** What is signed is what the trader pressed on, and what is on screen. */
function checkSigned(ask: TradeAsk, pressed: Screen, now: Screen, told: (why: string) => string) {
  assert.deepEqual([pressed.amount, now.amount], [now.amount, Number(ask.quote.amount_in) / 10 ** usd.decimals], told("not the amount on screen"));
  const fee = ask.maxFeeMist === null ? "Paid by Blast" : maxFeeText(ask.maxFeeMist);
  assert.deepEqual([pressed.fee, now.fee], [fee, fee], told("not the fee on screen"));
  assert.ok(Number(ask.quote.min_out) / 10 ** coin.decimals >= pressed.minimum, told("less than the press showed"));
}

const figure = (text: string) => Number(text.replace(/[^\d.]/g, ""));

const nothingSeen = { sent: 0, fees: 0, repeats: 0, moved: 0, late: 0, reloads: 0, refused: 0 };

/** One trader's afternoon with the coin's page and another tab of it, repeatable by its number. */
async function randomRun(t: test.TestContext, run: number, seen: typeof nothingSeen) {
  const random = randomFrom(run);
  const trail: string[] = [];
  const told = (why: string) => `${why}. Run ${run}: ${trail.join(", ")}`;
  /** What the world knows: the trade in the wallet now, and the buys that may still go through. */
  let running: Readonly<{ ask: TradeAsk; answer: ReturnType<typeof held>; allowed: () => Promise<void> }> | null = null;
  const open = new Set<string>();
  const screen = (): Screen => ({ label: page.label(), fee: page.fee(), minimum: figure(page.minimum()), amount: figure(page.amount().value), open: [...open] });
  let pressed: Screen = { label: "", fee: "", minimum: 0, amount: 0, open: [] };
  /** Nothing goes out beside a buy that the press did not ask about. */
  const checkAsked = () => {
    for (const digest of open) assert.ok(/twice/.test(pressed.label) && pressed.open.includes(digest), told(`a second trade beside ${digest}, and nobody was asked`));
  };
  const page = await openPage(t, {
    price: () => BigInt(random.pick([100, 100, 100, 99, 101])),
    trade: async (ask) => {
      assert.equal(running, null, told("a second trade beside one that is signed or sent"));
      checkSigned(ask, pressed, screen(), told);
      assert.ok(page.market(), told("sent from another order type"));
      trail.push("SIGNING");
      const answer = held();
      const allowed = () => refuseRepeat(place, "buy", ask.asked?.beside);
      running = { ask, answer, allowed };
      seen.fees += ask.maxFeeMist === null ? 0 : 1;
      seen.moved += /Price changed/.test(pressed.label) ? 1 : 0;
      return answer.promise;
    },
  });
  const press = async () => {
    if (page.off()) return;
    pressed = screen();
    trail.push(`press "${pressed.label}"`);
    await page.press();
  };
  /** The wallet signs, and the last check runs (`trade-send.ts`). Whether the trade went out. */
  const goesOut = async (allowed: () => Promise<void>): Promise<boolean> => {
    let out: boolean | null = null;
    void allowed().then(() => { out = true; }, () => { out = false; });
    for (let waited = 0; out === null && waited < 60; waited += 1) await page.wait(250);
    if (out) {
      checkAsked();
      seen.sent += 1;
      seen.repeats += open.size > 0 ? 1 : 0;
      trail.push("SENT");
    } else {
      seen.refused += 1;
      trail.push("refused beside another");
    }
    return out === true;
  };
  const answer = async () => {
    if (running === null) return;
    const { ask, answer: { resolve, reject }, allowed } = running;
    const how = random.pick(ANSWERS);
    if (how === "traded" || how === "undecided" || how === "lost") {
      // Another tab sends one while the wallet is open.
      if (random.below(3) === 0) await otherTab();
      if (!await goesOut(allowed)) resolve({ status: "failed", message: "Nothing was sent.", code: "not_sent" });
      else if (how === "lost") {
        // It went out, and then something broke on the way back. The page's shell looks no more, as it does after a reload.
        const digest = goes(ask);
        open.add(digest);
        leaveOpenTrade(digest);
        reject(new Error("broken"));
      } else {
        const outcome = outcomeOf(how, "0");
        if (outcome.status === "pending") open.add(outcome.digest!);
        resolve(outcome);
      }
    } else if (how === "broken") reject(new Error("no connection"));
    else resolve(outcomeOf(how, String(1_000_000 + random.below(9))));
    trail.push(how);
    running = null;
    await page.wait(350);
  };
  const settleOne = async () => {
    const digest = random.pick([...open]);
    if (!digest) return;
    open.delete(digest);
    const end = random.pick(["confirmed", "failed"] as const);
    trail.push(`${digest} ${end}`);
    sui.set(digest, end);
    await random.pick([
      // The form's own look finds it.
      () => page.wait(5_000),
      // This page's shell, or another tab.
      () => act(async () => void dropOpenTrade(place, digest, end)),
      () => act(async () => elsewhere((trades) => trades.filter((trade) => trade.digest !== digest))),
    ])();
    await page.wait(350);
  };
  /** The other tab asks by the same rule: it is a press there. */
  const otherTab = async () => {
    if (open.size > 1) return;
    const digest = `tab-${digests += 1}`;
    trail.push(digest);
    open.add(digest);
    await act(async () => elsewhere((trades) => [...trades, { digest, side: "buy", atMs: Date.now(), untilMs: Date.now() + 900_000 }]));
    await page.wait(1);
  };
  const reload = async () => {
    trail.push("reload");
    seen.reloads += 1;
    if (running !== null) {
      // Its answer has nobody to come back to: it went out before the page closed, or it never does.
      const { allowed } = running;
      if (random.below(2) === 0 && await goesOut(allowed)) open.add(undecided().digest);
      running = null;
    }
    await page.reload();
    await page.type("10");
  };
  const wait = async (ms: number) => { trail.push(`${ms} ms`); await page.wait(ms); };
  const steps = [
    press, press, press, press, press, press, answer, answer, answer, answer, answer, settleOne, settleOne, otherTab, otherTab, reload,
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
  while (running !== null) await answer();
  await page.wait(31_000);
  await page.type("20");
  for (let tries = 0; tries < 5 && running === null; tries += 1) await press();
  assert.ok(running !== null, told("locked"));
  assert.ok(await goesOut((running as { allowed: () => Promise<void> }).allowed), told("locked at the last check"));
  await page.close();
}

const allSeen = { ...nothingSeen };
for (const part of [0, 1, 2, 3]) test(`random orders of presses, edits, order types, reloads, another tab, refusals, expiry and late answers: one trade a press, and the one on screen (${part + 1} of 4)`, async (t) => {
  for (let run = part; run < 32; run += 4) await randomRun(t, run, allSeen);
});
test("the random orders came by everything they are for", (t) => {
  for (const [what, times] of Object.entries(allSeen)) assert.ok(times > 2, `${what}: ${times}`);
  t.diagnostic(JSON.stringify(allSeen));
});

/** Every way to leave the form while its trade is on its way: the record is not the form's, so the next one waits and asks. */
for (const [how, leave] of [
  ["closed and opened again", async (page) => { await page.show(false); await page.show(true); }],
  ["left for the coin picker and back", (page) => page.reload()],
] as const satisfies readonly (readonly [string, (page: Awaited<ReturnType<typeof openPage>>) => Promise<void>])[]) {
  for (const when of ["before it goes out", "while it is sent", "once nobody can say"] as const) test(`a trade is not forgotten by a form that is ${how}, ${when}`, async (t) => {
    const answer = held();
    let ask!: TradeAsk;
    let asks = 0;
    const page = await openPage(t, { trade: async (one) => { asks += 1; if (asks > 1) return { status: "traded" }; ask = one; return answer.promise; } });
    await page.press();
    let digest = "";
    const nobodyKnows = async () => { await act(async () => { leaveOpenTrade(digest); answer.resolve({ status: "pending", digest }); }); };
    if (when === "before it goes out") await leave(page);
    await act(async () => { digest = goes(ask); });
    if (when === "while it is sent") await leave(page);
    if (when !== "once nobody can say") assert.deepEqual([page.off(), asks], [true, 1], "the next form waits for it at once");
    await nobodyKnows();
    if (when === "once nobody can say") await leave(page);
    await page.wait(5_000);
    assert.deepEqual([page.label(), page.off()], ["Checking your last buy", true]);
    await page.wait(26_000);
    assert.match(page.text(), /Your last buy may still go through/);
    await page.press();
    assert.deepEqual([asks, page.label()], [1, "You may buy twice. Confirm buy"]);
    await page.press();
    assert.equal(asks, 2, "nobody is locked out");
  });
}

for (const end of ["pending", "confirmed", "failed"] as const) test(`an error after the trade went out never says that nothing was sent: ${end}`, async (t) => {
  let digest = "";
  const page = await openPage(t, { trade: async (ask) => {
    digest = goes(ask);
    if (end === "pending") leaveOpenTrade(digest);
    else dropOpenTrade(place, digest, end);
    throw new Error("the page broke while it showed it");
  } });
  await page.press();
  assert.doesNotMatch(page.text(), /Nothing was sent/);
  assert.match(page.label(), { pending: /^Checking your last buy$/, confirmed: /^Successful$/, failed: /^Buy / }[end]);
  assert.equal(/Swap failed on Sui/.test(page.text()), end === "failed");
});

test("Sell X for Y asks about the sell of X, in its own word, and Buy Y about the buy of Y", async (t) => {
  const [x, y] = [FIXTURE_COINS[2]!, FIXTURE_COINS[3]!];
  const asks: TradeAsk[] = [];
  const page = await openPage(t, { pair: { inCoin: x, outCoin: y, focus: x.key }, trade: async (ask) => { asks.push(ask); return { status: "traded" }; } });
  keepOpenTrade({ coin: x.coinType, address: place.address }, { digest: "sold-x", side: "sell", sponsored: false, tapped: true }, Date.now() - 40_000);
  await act(async () => leaveOpenTrade("sold-x"));
  await page.wait(5_000);
  assert.match(page.text(), /Your last sell may still go through/);
  await page.press();
  assert.deepEqual([asks.length, page.label()], [0, "You may sell twice. Confirm sell"]);
  await page.press();
  assert.deepEqual(asks[0]!.asked, { coin: x.coinType, side: "sell", word: "sell", beside: ["sold-x"] });
});

test("a press that loses its price to the end of an older trade says so, and the next one trades; an edit needs no word", async (t) => {
  const asks: TradeAsk[] = [];
  let answered = Promise.withResolvers<void>();
  answered.resolve();
  const page = await openPage(t, { pair: { inCoin: coin, outCoin: usd, focus: coin.key }, quoted: () => answered.promise, trade: async (ask) => { asks.push(ask); return { status: "traded" }; } });
  keepOpenTrade(place, { digest: "bought", side: "buy", sponsored: false, tapped: true }, Date.now() - 40_000);
  await act(async () => leaveOpenTrade("bought"));
  await page.wait(5_000);
  assert.match(page.text(), /Your last buy may still go through/);
  const pressed = async () => {
    answered = Promise.withResolvers();
    await page.press();
    assert.equal(page.label(), "Selling…");
  };
  await pressed();
  await act(async () => dropOpenTrade(place, "bought", "confirmed"));
  answered.resolve();
  await page.wait(1_000);
  assert.deepEqual([asks.length, page.off()], [0, false]);
  assert.equal(page.alert(), "Not sent, press again.");
  await page.press();
  assert.equal(asks.length, 1);
  assert.equal(page.alert(), "");
  await page.wait(5_000);

  await page.type("20");
  await pressed();
  await page.type("30");
  answered.resolve();
  await page.wait(1_000);
  assert.equal(asks.length, 1);
  assert.equal(page.alert(), "");
});

test("a price that was refused as busy too often waits for a press, which asks for it again", async (t) => {
  let full = true;
  const page = await openPage(t, { full: () => full, trade: () => held().promise });
  assert.match(page.text(), /Couldn’t get a price\. Checking again…/);
  assert.equal(page.label(), "Can’t trade right now");
  for (const wait of [2_000, 4_000, 8_000, 16_000, 30_000]) await page.wait(wait);
  assert.match(page.text(), /Couldn’t get a price\. Try again\./);
  assert.deepEqual([page.label(), page.off()], ["Price didn’t load. Try again", false]);
  full = false;
  await page.press();
  assert.doesNotMatch(page.text(), /Couldn’t get a price/);
  assert.match(page.label(), /^Buy .*KSTL$/);
  assert.equal(page.off(), false);
});
