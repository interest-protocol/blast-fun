import assert from "node:assert/strict";
import test from "node:test";
import { ObjectError, type ClientWithCoreApi } from "@mysten/sui/client";
import { bcs } from "@mysten/sui/bcs";

import { createParchmentApi } from "./api.ts";
import { createParchmentChain } from "./chain.ts";
import { EVENTS, MARKETS, PACKAGES, PARTIAL_CLOSE_EVENT } from "./contracts.ts";
import { parchmentSettingsSchema } from "./settings.ts";
import { createParchment } from "./venue.ts";

const NOW = 1_798_412_941_000;
const OWNER = `0x${"a7".repeat(32)}`;
const ACCOUNT = `0x${"ac".repeat(32)}`;
const CAP = `0x${"ca".repeat(32)}`;
const PUMP = MARKETS.find(({ symbol }) => symbol === "PUMP")!.objectId;
const signal = AbortSignal.timeout(10_000);

/** Parchment's answers of 27 December 2026, cut to one market and one position. */
const market = {
  marketId: PUMP, symbol: "PUMP", status: "1n", enabled: true, delisted: false, opensPaused: false, closesPaused: false, oracleKilled: false, paramsStale: false, sessionState: null, sessionEndsAtMs: null,
  execFee: "5000n", openTakerFeeBps: "0n", winFeeBps: "300n", longOi: "0n", shortOi: "49750000n", maxLongOi: "25000000000n", maxShortOi: "25000000000n",
  longLockedExposure: "0n", shortLockedExposure: "49750000n", maxLongExposure: "10000000000000n", maxShortExposure: "10000000000000n",
  impact: { closeFeePpm: "40n", deadbandPpm: "20n", sizeCostFreeSkew: "2500000000n", sizeCostSkewScale: "75000000000000n", sizeCostMaxPpm: "500n", winCurveCPpm: "273n" },
  risk: { bustBufferWad: "750000000000000n", minLeverage: "50n", maxLeverage: "600n", minMargin: "900000n", minNotional: "45000000n", maxPositionNotional: "10000000000n", maxAccountNotional: "1250000000000n" },
  timing: { minHoldMs: "10000n" }, price: { priceWad: "3403430000000000n", timestampMs: `${NOW}n`, maxAgeMs: "10000n", status: "live" },
};
const position = {
  positionId: "18416n", accountId: ACCOUNT, marketId: PUMP, isLong: false, leverage: "50n", margin: "995000n", notional: "49750000n", winningExposure: "49750000n", entryWad: "3387940000000000n", bustWad: "3453107025900000n",
  deadbandPpm: "20n", sizeCostPpm: "0n", winCurveCPpm: "273n", closeFeePpm: "40n", winFeeBps: "300n", longHoldExtraBps: "0n", openedAtMs: "1798410286203n", autoCloseAtMs: null, status: "open",
};
const answers = {
  "/markets": { markets: [market, { ...market, marketId: "0x1", risk: null }] },
  "/markets/stats": { markets: [{ marketId: PUMP, volume24h: "99500000n", price24hAgoWad: "3400000000000000n", openInterestLong: "0n", openInterestShort: "49750000n" }] },
  "/config": {
    packageId: PACKAGES.core as string, tradePackageId: PACKAGES.trade as string, partialClose: true, trim: { maxShareBps: "9184n" },
    longHoldFee: { enabled: true, freeMs: "3600000n", maxExtraBps: "420n", slopeBpsPerH: "20n" }, partialCloseMinSlice: { margin: "1n", notional: "500000n" },
  },
  "/payout-cap": {
    enabled: true, poolCash: "24454321622n", sideBudget: "122271608110n", sides: [{ marketId: PUMP, isLong: false, committed: "19900000n", positions: "1n" }],
    params: { leverages: ["400n", "1000n"], multiplesBps: ["200000n", "500000n"], poolShareBps: "1000n" },
  },
  [`/accounts/${OWNER}`]: { accounts: [{ accountId: ACCOUNT, owner: OWNER, free: "21580000n", openNotional: "49750000n" }] },
  [`/accounts/${OWNER}/positions`]: { positions: [position], nextCursor: null },
  [`/accounts/${OWNER}/payout-cap`]: { positions: [{ positionId: "18416n", maxPayoutLeft: "19900000n" }] },
  [`/accounts/${OWNER}/orders`]: { orders: [] as object[], nextCursor: null },
  [`/accounts/${OWNER}/queue`]: { net: "0n" },
};

/** A wallet with one account, the events of the real close of position 18415, and of a real half close by the same account. */
const REQUEST = "ncsgYp+/9GNh5CGh4AiHngmDbM98EWkyXHaDI/YVi7cGknhaFrYPdGl1v3vv3KWd4TZf4SWw6msPb/hjTZvL6dS1y4lZQp6lgKa+yApjQPsf6XNQqNZUpPk6EWLFrDohQyVoSm9yES+uhRlisWJFyw/ewV7uF6pUqTbrSyWqazeKvKhr/2BMgHeZHU177bLUb4WVdIVISScFRLf2jbNjpAEBAAAAAAAAAAAAAAAAAAAAAO9HAAAAAAAAgKhfvDPXpMRVAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACIEwAAAAAAACj9hrmiAQAAOCSHuaIBAAA4JIe5ogEAAMA3h7miAQAAAAAAAAAAAAA=";
const CLOSED = "70cAAAAAAAAGknhaFrYPdGl1v3vv3KWd4TZf4SWw6msPb/hjTZvL6YJPFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==";
const FINAL = "ncsgYp+/9GNh5CGh4AiHngmDbM98EWkyXHaDI/YVi7cGknhaFrYPdGl1v3vv3KWd4TZf4SWw6msPb/hjTZvL6dS1y4lZQp6lgKa+yApjQPsf6XNQqNZUpPk6EWLFrDohiryoa/9gTIB3mR1Ne+2y1G+FlXSFSEknBUS39o2zY6QBAO9HAAAAAAAAAHR2STZUntlVAAAAAAAAAGgIh7miAQAAAAAAAAAAAACIEwAAAAAAADkJh7miAQAAEj5FAN41vLwn+ruuBHK5qtx0jrhZsp/iwSk1hsNojMYAAAAAAAAAAA==";
const PART = "TkYAAAAAAAAGknhaFrYPdGl1v3vv3KWd4TZf4SWw6msPb/hjTZvL6UYl1YR7HL4yYpaw/PNB0ewmYyhb2bLJ/bsYxCKSMpYCAOC7KW9vFwgAAAAAAAAAAHxufQEAAAAAiA19CQIAAACIDX0JAgAAAHxufQEAAAAAiA19CQIAAACIDX0JAgAAADTdOAAAAAAAcNExAAAAAAAAAAAAAAAAAADsP68BAAAAAA==";
/** The same event with other bytes from `at` on. */
const changed = (bytes: string, at: number, ...to: number[]) => { const copy = Buffer.from(bytes, "base64"); copy.set(to, at); return copy.toString("base64"); };
const event = (name: string, bytes: string, from = EVENTS) => ({ eventType: `${from}::Event<${from}::${name}>`, bcs: Buffer.from(bytes, "base64") });
const sent: Readonly<Record<string, readonly object[]>> = {
  request: [event("OrderRequestedEventV1", REQUEST)], final: [event("ClosePositionEventV1", CLOSED), event("OrderFinalizedEventV1", FINAL)], copy: [event("OrderFinalizedEventV1", FINAL, `0x${"66".repeat(32)}::events`)],
  part: [{ eventType: PARTIAL_CLOSE_EVENT, bcs: Buffer.from(changed(changed(PART, 0, 0xef, 0x47), 152, 1), "base64") }, event("OrderFinalizedEventV1", FINAL)],
  session: [event("OrderFinalizedEventV1", changed(FINAL, 129, 13))], sessionOpen: [event("OrderFinalizedEventV1", changed(FINAL, 128, 0, 13))],
};
const ended = new Map<string, "notFound" | "unknown">();
const [TRADER, TRADERS, ORDER] = [`0x${"b1".repeat(32)}`, "0x0692785a16b60f746975bf7befdca59de1365fe125b0ea6b0f6ff8634d9bcbe9", "0x9dcb20629fbff46361e421a1e008879e09836ccf7c1169325c768323f6158bb7"] as const;
const client = {
  core: {
    listOwnedObjects: async ({ owner }: { owner: string }) => ({ objects: [{ objectId: CAP, content: bcs.struct("Cap", { id: bcs.Address, account: bcs.Address }).serialize({ id: CAP, account: owner === TRADER ? TRADERS : ACCOUNT }).toBytes() }], hasNextPage: false }),
    getObjects: async ({ objectIds }: { objectIds: string[] }) => ({ objects: objectIds.map((objectId) => (ended.has(objectId) ? new ObjectError(ended.get(objectId)!, "", { reason: ended.get(objectId)! }) : { objectId, owner: { $kind: "Shared", Shared: { initialSharedVersion: "1200000000" } } })) }),
    getTransaction: async ({ digest }: { digest: string }) => ({ Transaction: { effects: { status: { success: true } }, events: sent[digest] } }),
  },
} as unknown as ClientWithCoreApi;

function venue(settings: object, change: (given: typeof answers) => void = () => undefined) {
  const given = structuredClone(answers);
  change(given);
  const fetch = (async (url: URL | string) => {
    const path = new URL(String(url)).pathname.replace("/api/parchment", "") as keyof typeof answers;
    return given[path] ? Response.json({ data: given[path] }) : new Response("{}", { status: 404 });
  }) as typeof globalThis.fetch;
  return createParchment({ api: createParchmentApi({ fetch, now: () => NOW }), chain: createParchmentChain(() => client), settings: () => parchmentSettingsSchema.parse(settings), now: () => NOW });
}
type Accounts = { accounts: { free: string; openNotional: string }[] };
const names = (transaction: unknown) => (transaction as { getData(): { commands: { MoveCall?: { function: string } }[] } }).getData().commands.flatMap(({ MoveCall }) => MoveCall?.function ?? []);
const LONG = { marketId: PUMP, isLong: true, leverage: 100, spend: 10_000_000n };

test("off by default: nobody opens, and everybody can still close and take the money back", async () => {
  const off = venue({});
  assert.deepEqual(await off.quoteOpen(LONG), { refused: "off" });

  const close = await off.quoteClose(OWNER, 18_416n, 10_000);
  assert.ok("close" in close);
  // Parchment's own preview for this position and price, less the 0.005 of the request.
  assert.equal(close.result?.returns, 765_549n - 5_000n);
  assert.deepEqual(names(await off.buildClose(OWNER, close, signal)), ["assert_exec_fee_at_most", "zero", "request_close"]);

  const back = await off.buildWithdraw(OWNER, ACCOUNT, signal);
  assert.ok("transaction" in back);
  assert.equal(back.atoms, 21_580_000n);
  assert.deepEqual(names(back.transaction), ["withdraw"]);
});

test("an offer says what can be lost, what can be won, and where everything is gone", async () => {
  const on = venue({ open: true });
  const quote = await on.quoteOpen(LONG);
  assert.ok("open" in quote);
  assert.equal(quote.open.marginAtoms + quote.open.execFeeAtoms, 10_000_000n);
  assert.equal(quote.size, 999_500_000n);
  assert.equal(quote.liquidation.distanceBps, 92);
  // 20 times the margin, less 3% and the close fee, and the margin back.
  assert.equal(quote.mostReturned, 9_995_000n + 199_900_000n - 5_997_000n - 39_980n);
  assert.equal(quote.priceLimit, "none");
  assert.deepEqual(names(await on.buildOpen(OWNER, quote, signal)), ["deposit", "assert_exec_fee_at_most", "zero", "request_open"]);
  const fee = { id: 7, feeBps: 100 };
  const charged = await venue({ open: true, builder: { ...fee, newTrades: true } }).quoteOpen(LONG);
  assert.ok("open" in charged);
  assert.deepEqual(await venue({ open: true, builder: { ...fee, newTrades: false } }).buildOpen(OWNER, charged, signal), { refused: "quote_changed" });
  const heavy = venue({ open: true }, (given) => { (given[`/accounts/${OWNER}`] as Accounts).accounts[0]!.openNotional = "1249500000000n"; });
  assert.deepEqual(await heavy.buildOpen(OWNER, quote, signal), { refused: "too_large" });
});

test("no offer for a trade that Parchment would refuse, or could stop filling", async () => {
  const refused = async (change: (given: typeof answers) => void, ask: Partial<typeof LONG> = {}) => {
    const quote = await venue({ open: true }, change).quoteOpen({ ...LONG, ...ask });
    return "refused" in quote ? quote.refused : null;
  };
  const same = () => undefined;
  assert.equal(await refused((given) => { given["/config"].tradePackageId = `0x${"77".repeat(32)}`; }), "app_update_needed");
  assert.equal(await refused((given) => { given["/markets"].markets[0]!.price!.timestampMs = `${NOW - 10_001}n`; }), "price_stale");
  assert.equal(await refused((given) => { given["/markets"].markets[0]!.opensPaused = true; }), "market_paused");
  assert.equal(await refused((given) => { (given["/markets"].markets[0] as { sessionState: string | null }).sessionState = "closed"; }), "market_closed");
  assert.equal(await refused((given) => { given["/payout-cap"].sideBudget = "199899999n"; }), "market_full");
  assert.equal(await refused((given) => { given["/markets"].markets[0]!.maxLongOi = "999499999n"; }), "market_full");
  assert.equal(await refused(same, { leverage: 601 }), "leverage");
  assert.equal(await refused(same, { spend: 904_999n }), "too_small");
  assert.equal(await refused(same, { spend: 200_000_000n }), "too_large");
  assert.equal(await refused(same, { marketId: "0x1" }), "market_unknown");
});

test("a part closes only while both parts are large enough, and one close runs at a time", async () => {
  const large = venue({}, (given) => { Object.assign((given[`/accounts/${OWNER}/positions`] as { positions: object[] }).positions[0]!, { margin: "1990000n", notional: "99500000n", winningExposure: "99500000n" }); });
  const held = (await large.positions(OWNER))[0]!;
  assert.equal(held.maxClosePartBps, 5_477);
  const half = await large.quoteClose(OWNER, 18_416n, 5_000);
  assert.ok("close" in half && half.close.shareBps === 5_000);
  assert.deepEqual(await large.quoteClose(OWNER, 18_416n, 5_478), { refused: "part_too_large" });
  assert.equal(half.mayCloseAll, true);
  // The account pays the fee of the request, so a small part can close. With an empty account the part pays it and must be larger.
  assert.equal((await venue({}).positions(OWNER))[0]!.maxClosePartBps, 954);
  const empty = (margin: string, notional: string) => venue({}, (given) => {
    (given[`/accounts/${OWNER}`] as Accounts).accounts[0]!.free = "4999n";
    Object.assign((given[`/accounts/${OWNER}/positions`] as { positions: object[] }).positions[0]!, { margin, notional, winningExposure: notional });
  });
  assert.deepEqual(await empty("1990000n", "99500000n").quoteClose(OWNER, 18_416n, 4_000), { refused: "part_too_small" });
  assert.equal((await empty("995000n", "49750000n").positions(OWNER))[0]!.maxClosePartBps, 0);

  const running = venue({}, (given) => {
    given[`/accounts/${OWNER}/orders`]!.orders = [{ orderId: "0x1", accountId: ACCOUNT, marketId: PUMP, kind: "close", positionId: "18416n", status: "pending", requestedMs: `${NOW}n`, finalDigest: null }];
  });
  assert.deepEqual(await running.quoteClose(OWNER, 18_416n, 10_000), { refused: "position_pending" });
});

test("a win whose limit isn't known yet is never shown, and the position still closes", async () => {
  const early = venue({}, (given) => { given[`/accounts/${OWNER}/payout-cap`]!.positions = []; });
  const held = (await early.positions(OWNER))[0]!;
  assert.deepEqual([held.ifClosedNow, held.mostReturned], [null, null]);
  const close = await early.quoteClose(OWNER, 18_416n, 10_000);
  assert.ok("close" in close && close.result === null);
  assert.deepEqual(names(await early.buildClose(OWNER, close, signal)), ["assert_exec_fee_at_most", "zero", "request_close"]);
});

test("a person takes back their own waiting request, without Parchment's service", async () => {
  const down = (at: number) => createParchment({
    api: createParchmentApi({ fetch: async () => { throw new Error("down"); } }), chain: createParchmentChain(() => client), settings: () => parchmentSettingsSchema.parse({}), now: () => at,
  });
  assert.deepEqual(names(await down(NOW).buildCancel(TRADER, "request", signal)), ["cancel"]);
  assert.deepEqual(await down(1_798_408_964_000).buildCancel(TRADER, "request", signal), { refused: "too_early" });
  assert.deepEqual(await down(NOW).buildCancel(OWNER, "request", signal), { refused: "no_account" });
  assert.equal((await down(NOW).orderEnd("request", signal, "final"))?.end, "filled");
  ended.set(ORDER, "unknown");
  await assert.rejects(down(NOW).buildCancel(TRADER, "request", signal), ObjectError);
  ended.set(ORDER, "notFound");
  assert.deepEqual(await down(NOW).buildCancel(TRADER, "request", signal), { refused: "order_ended" });
});

test("only Parchment's own event on Sui ends an order", async () => {
  const chain = createParchmentChain(() => client);
  const order = await chain.orderOf("request", signal);
  assert.equal(order!.orderId, ORDER);
  assert.deepEqual(await chain.end(order!.orderId, "final", signal), { end: "filled", positionId: 18_415n, priceWad: 1_583_654_309_810_000_000_000n, atMs: 1_798_408_964_409, closed: "all", queued: false });
  assert.equal(await chain.end(order!.orderId, "copy", signal), null);
  assert.equal(await chain.end(ACCOUNT, "final", signal), null);
  const ends = await Promise.all(["part", "session", "sessionOpen"].map(async (digest) => { const end = await chain.end(ORDER, digest, signal); return [end?.end, end?.closed, end?.queued]; }));
  assert.deepEqual(ends, [["filled", "part", true], ["session_closed", null, false], ["not_filled", null, false]]);
});
