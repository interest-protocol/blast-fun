import { createTestQueryClient } from "#web/lib/query/test-client.ts";
import assert from "node:assert/strict";
import test from "node:test";

import type { FeedItem } from "@blast/core/modules/social/contracts/items.ts";

import { STORY_NOW, TIDE, tideFacts } from "../../../../test/fixtures/social/commit/commit-fixtures.ts";
import { fixtureRoutedQuote, fixtureWallet } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";
import type { SocialTradeQuoteRequest } from "@blast/core/modules/social/contracts/trades.ts";
import { walletCoinViews } from "../coins/coin-model";
import type { CommitBlastInput } from "./CommitPanel";
import type { CommitFacts, CommitKit, CommitSendResult } from "./commit-kit";
import { createCommitQuotes } from "./commit-quote";
import { heldAvailableUsd, heldRefusalText, heldTargetOfItem, heldTargetOfPresale, heldTrade, judgeHeldBlast, sendHeldBlast } from "./use-held-blast.ts";

/**
 * R3-13: a held blast's money path is the one commit module's. The release is
 * judged on the commit quote's fresh facts by `commit/quote.ts`'s refusals, in
 * the gate's words, before anything is built; the write is one `kit.send` —
 * the dialog's own flow (T-024's intent with the digest as its key, R3-27's
 * log, the toast and the sound) — with the held amount, the sale's own coin
 * when it covers it (else one other coin, routed), no why, and the post it
 * came through.
 */

type Sent = Readonly<{ facts: CommitFacts; input: CommitBlastInput; options: unknown }>;

type Coins = ReturnType<typeof walletCoinViews> | null | Error;

function fakeKit(answer: CommitFacts | null, result: CommitSendResult = { status: "sent", digest: "4vJ9" }, coins?: Coins, quotePayment: CommitKit["quotePayment"] = async () => assert.fail("unexpected swap quote")) {
  const sent: Sent[] = [];
  let reads = 0;
  let walletReads = 0;
  const kit: Pick<CommitKit, "quotes" | "send" | "quotePayment" | "walletCoins"> = {
    ...(coins === undefined ? {} : {
      walletCoins: {
        peek: () => (coins instanceof Error ? null : coins),
        read: async () => { walletReads += 1; if (coins instanceof Error) throw coins; return coins; },
      },
    }),
    quotePayment,
    quotes: createCommitQuotes<CommitFacts>({
      client: createTestQueryClient(),
      read: async () => {
        reads += 1;
        return answer;
      },
    }),
    send: async (facts, input, options) => {
      sent.push({ facts, input, options });
      return result;
    },
  };
  return {
    kit,
    sent,
    get reads() {
      return reads;
    },
    get walletReads() {
      return walletReads;
    },
  };
}

async function hold(facts: CommitFacts | null, amountUsd: number, nowMs = STORY_NOW, coins?: Coins, quotePayment?: CommitKit["quotePayment"]) {
  const fake = fakeKit(facts, undefined, coins, quotePayment);
  const judged = await judgeHeldBlast(fake.kit, TIDE.presaleId, amountUsd, nowMs);
  if ("refusal" in judged) return { fake, refusal: judged.refusal, addFunds: judged.addFunds === true };
  await sendHeldBlast(fake.kit, judged, { entryId: "a:post-1", through: "Mira" });
  return { fake, refusal: null, addFunds: false, trade: heldTrade(TIDE, judged) };
}

test("R3-13-AC-4: a charged release sends exactly one commit with that amount, in USDC, with no why, crediting the post it came through", async () => {
  const { fake, refusal } = await hold(tideFacts(), 100);
  assert.equal(refusal, null);
  assert.equal(fake.sent.length, 1, "one write");
  const [one] = fake.sent;
  assert.deepEqual(one!.input, { payWith: "USDC", pay: 100, usd: 100, quote: 100, why: "" });
  assert.deepEqual(one!.options, { source: { entryId: "a:post-1", through: "Mira" } });
  assert.equal(one!.facts.sale?.presaleId, TIDE.presaleId, "judged on the commit quote's own facts");
  assert.equal(fake.reads, 1, "one quote read at the release");
});

test("a held buy hears each step, so its button can say it is checking a lost answer", async () => {
  const { kit, sent } = fakeKit(tideFacts());
  const judged = await judgeHeldBlast(kit, TIDE.presaleId, 100, STORY_NOW);
  assert.ok(!("refusal" in judged));
  const onPhase = () => undefined;
  await sendHeldBlast(kit, judged, null, onPhase);
  assert.deepEqual(sent[0]!.options, { onPhase });
});

test("R3-13-AC-5: a quote refusal (below the minimum) sends nothing and says the refusal's own words", async () => {
  const { fake, refusal } = await hold(tideFacts({ sale: { minCommitment: 500 } }), 100);
  assert.equal(refusal, "The minimum is $500");
  assert.deepEqual(fake.sent, []);
});

test("a held release uses the exact input balance even if the holdings view has more", async () => {
  const wallet = fixtureWallet();
  const fake = fakeKit({ ...tideFacts(), wallet });
  const inputBalance = {
    peek: () => null,
    async read(address: string, coinType: string) {
      assert.equal(address, wallet.address);
      assert.equal(coinType, wallet.coins?.find((coin) => coin.symbol === "USDC")?.coin_type);
      return 95_240_600n;
    },
  };
  const judged = await judgeHeldBlast({ ...fake.kit, inputBalance }, TIDE.presaleId, 100, STORY_NOW);
  assert.deepEqual(judged, { refusal: "No single coin covers $100.00. Most: $95.24 in USDC. Nothing was sent.", addFunds: true });
});

test("R3-13-AC-10: a sale that closed while held refuses at the release with its own copy, and writes nothing", async () => {
  const closedByClock = await hold(tideFacts(), 100, TIDE.endMs + 1);
  assert.equal(closedByClock.refusal, "Tidal isn't taking commitments");
  assert.deepEqual(closedByClock.fake.sent, []);
  const funded = await hold(tideFacts({ sale: { lifecycle: "funded" } }), 100);
  assert.equal(funded.refusal, "Tidal isn't taking commitments");
  assert.deepEqual(funded.fake.sent, []);
});

test("R3-13: the balance, the wallet cap and the blasting-off wall all refuse before anything is built", async () => {
  // The balance moved under the hold: re-checked at the release.
  const poorer = await hold(tideFacts({ viewer: { usdc: 60, sui: 0 } }), 100);
  assert.equal(poorer.refusal, "No single coin covers $100.00. Most: $60.00 in USDC. Nothing was sent.");
  assert.equal(poorer.addFunds, true, "the toast offers Add funds");
  // The cap counts what the wallet already holds.
  const capped = await hold(tideFacts({ sale: { walletCap: 1_000 }, viewer: { committed: 950 } }), 100);
  assert.equal(capped.refusal, "The most one wallet can put in is $1,000");
  // No deployment manifest here: the published line, the same as the dialog's.
  const off = await hold(tideFacts({ blockers: ["presale_not_deployed"] }), 100);
  assert.equal(off.refusal, "Buying opens once the sale contract is live on Sui mainnet. Nothing is sent until then.");
  // An unreadable sale.
  const unreadable = await hold(null, 100);
  assert.equal(unreadable.refusal, "That didn’t go through");
  for (const result of [poorer, capped, off, unreadable]) assert.deepEqual(result.fake.sent, []);
});

/** Kai with no USDC and SUI at $2: a USDC sale's hold routes from SUI. */
function suiOnly() {
  const wallet = fixtureWallet("sponsored", { usdc: 0n, kstl: 0n, lumn: 0n });
  const coins = wallet.coins!.map((coin) => (coin.symbol === "SUI" ? { ...coin, atoms: "80000000000", usd_price: "2" } : coin));
  const facts = { ...tideFacts({ viewer: { usdc: 0, sui: 80, suiUsd: 2 } }), wallet: { ...wallet, coins } };
  return { facts, coins: walletCoinViews(facts.wallet) };
}

test("the sale's coin short and SUI covers it: one swap-and-commit order from SUI, never a coin chosen elsewhere", async () => {
  const { facts, coins } = suiOnly();
  const requests: SocialTradeQuoteRequest[] = [];
  // SUI at $2: 1 USDC atom for every 1,000 ÷ 2 SUI atoms.
  const { fake, refusal, trade } = await hold(facts, 100, STORY_NOW, coins, async (request) => {
    requests.push(request);
    return { status: "ok", httpStatus: 200, body: fixtureRoutedQuote(request, { num: 2n, den: 1_000n }, { nowMs: STORY_NOW }) };
  });
  assert.equal(refusal, null);
  assert.deepEqual([trade?.amount, trade?.routed], ["50.3015085 SUI", true], "shown as a buy paid by a swap");
  assert.equal(fake.walletReads, 1);
  // Exact-out: 100 USDC grossed for the 0.5% slippage, plus 10 bps and an atom of re-route drift.
  assert.deepEqual([requests[0]?.amount_out, requests[0]?.amount_in], ["100603017", undefined]);
  assert.deepEqual(fake.sent[0]?.input, { payWith: "USDC", pay: 50.3015085, usd: 100.1, quote: 100.100001, why: "", swapQuoteId: "q1.fixture_route_50301508500", quoteAtoms: "100100001", paymentSymbol: "SUI", paymentAtoms: "50301508500", paymentDecimals: 9 });
});

test("the sale's coin covers it: the wallet's other coins are never read", async () => {
  const fake = await hold(tideFacts(), 100, STORY_NOW, new Error("must not be read"));
  assert.equal(fake.refusal, null);
  assert.equal(fake.fake.walletReads, 0);
});

test("a wallet read that fails, or a wallet with no coin list, is unreadable: nothing is guessed and nothing sent", async () => {
  const { facts } = suiOnly();
  for (const coins of [new Error("offline"), null]) {
    const result = await hold(facts, 100, STORY_NOW, coins);
    assert.equal(result.refusal, "That didn’t go through");
    assert.equal(result.addFunds, false);
    assert.deepEqual(result.fake.sent, []);
  }
});

test("the ladder: the highest rung one coin covers, null until the wallet's other coins are read", async () => {
  const { facts, coins } = suiOnly();
  const unread = fakeKit(facts, undefined, null);
  const read = fakeKit(facts, undefined, coins);
  try {
    assert.equal(heldAvailableUsd(read.kit, TIDE.presaleId, STORY_NOW), null, "no sale read yet");
    await Promise.all([unread.kit.quotes.fresh(TIDE.presaleId), read.kit.quotes.fresh(TIDE.presaleId)]);
    assert.equal(heldAvailableUsd(unread.kit, TIDE.presaleId, STORY_NOW), null, "the sale's coin is short and the other coins are unread: wait, never guess");
    // $159.96 of SUI after its gas reserve, less the route's 0.8%: $100 is the highest rung.
    assert.equal(heldAvailableUsd(read.kit, TIDE.presaleId, STORY_NOW), 100);
  } finally {
    unread.kit.quotes.dispose();
    read.kit.quotes.dispose();
  }
});

test("a hold on a SUI sale its SUI covers pays SUI directly, sized at SUI's price", async () => {
  const { fake, refusal, trade } = await hold(tideFacts({ sale: { quoteCoin: "SUI" } }), 100);
  assert.equal(refusal, null);
  assert.deepEqual([trade?.coin, trade?.amount, trade?.routed], [TIDE.presaleId, "29.239766082 SUI", false]);
  assert.equal(fake.sent[0]?.input.payWith, "SUI");
  assert.equal(fake.sent[0]?.input.pay, 29.239766082, "what it says is what it sends, to the last digit");
});

test("R3-13: the refusal words are the gate's (commitErrorText), and the wall's are the published line", () => {
  assert.equal(heldRefusalText(null), "That didn’t go through");
});

test("R3-13: a post's target credits that post at the release; a sale's carries no source", () => {
  const presale = {
    presale_id: "0xabc",
    name: "Meridian",
    lifecycle: "open",
  } as unknown as NonNullable<FeedItem["presale"]>;
  const item = { entry_id: "a:entry", presale, actor: { type: "account", callsign: "mira", display_name: "Mira" } } as unknown as FeedItem;
  const target = heldTargetOfItem(item, "kai");
  assert.ok(target);
  assert.equal(target.presaleId, "0xabc");
  assert.equal(target.open, true);
  assert.equal(target.source?.().entryId, "a:entry");
  const sale = heldTargetOfPresale({ ...presale, lifecycle: "funded" });
  assert.equal(sale.open, false, "only an open sale charges");
  assert.equal(sale.source, undefined);
  assert.equal(heldTargetOfItem({ ...item, presale: null } as unknown as FeedItem, "kai"), null);
});

test("#588: a sale scheduled to open later does not charge until its start", () => {
  const presale = { presale_id: "0xabc", name: "Meridian", lifecycle: "open", start_ms: 2_000, raised: "0", raise_target: "250000000000" } as unknown as NonNullable<FeedItem["presale"]>;
  assert.equal(heldTargetOfPresale(presale, 1_999).open, false);
  assert.equal(heldTargetOfPresale(presale, 2_000).open, true);
  const item = { entry_id: "a:entry", presale, actor: null } as unknown as FeedItem;
  assert.equal(heldTargetOfItem(item, null, 1_999)?.open, false);
});

test("R3-13: a held blast builds no commit of its own — no fetch, no second flow — and the old commitHold path is gone", async () => {
  const { readFile } = await import("node:fs/promises");
  const read = (path: string) => readFile(new URL(path, import.meta.url), "utf8");
  // The code, not its comments (which name the flow it goes through).
  const code = async (path: string) => (await read(path)).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  for (const path of [
    "./use-held-blast.ts",
    "../../blast-feel/use-feel-hold.ts",
    "../../blast-feel/feel-hold-gesture.ts",
    "../../blast-feel/feel-hold-release.ts",
  ]) {
    const source = await code(path);
    assert.doesNotMatch(source, /\bfetch\(|callSocialApi|Authorization|runCommit|commit-run|signTransaction|registerIntent/, `${path} builds no commit`);
  }
  // Its only write is the kit's send — the commit dialog's own blast.
  assert.match(await code("./use-held-blast.ts"), /kit\.send\(/);
  for (const path of ["./CommitHost.tsx", "../feed-ui/shell-bridge.tsx", "../post/PostCard.tsx"]) {
    assert.doesNotMatch(await code(path), /commitHold|CommitHold/, `${path} still carries the superseded hold path`);
  }
});
