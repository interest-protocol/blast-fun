import assert from "node:assert/strict";
import test from "node:test";
import { ObjectError, type ClientWithCoreApi } from "@mysten/sui/client";
import { bcs } from "@mysten/sui/bcs";

import type { PerpCaller, PerpPlan } from "../actions.ts";
import { createParchmentVenue } from "./actions.ts";
import { createParchmentApi } from "./api.ts";
import { createParchmentChain } from "./chain.ts";
import { EVENTS, FREE_BALANCES, MARKETS, PACKAGES, PARTIAL_CLOSE_EVENT } from "./contracts.ts";
import { parchmentSettingsSchema } from "./settings.ts";
import { closeTransaction, openTransaction, withdrawTransaction } from "./transactions.ts";
import { createParchment, type OpenAsk } from "./venue.ts";

const NOW = 1_798_412_941_000;
const OWNER = `0x${"a7".repeat(32)}`;
const ACCOUNT = `0x${"ac".repeat(32)}`;
const CAP = `0x${"ca".repeat(32)}`;
const [TRADER, TRADERS, ORDER] = [`0x${"b1".repeat(32)}`, "0x0692785a16b60f746975bf7befdca59de1365fe125b0ea6b0f6ff8634d9bcbe9", "0x9dcb20629fbff46361e421a1e008879e09836ccf7c1169325c768323f6158bb7"] as const;
const PUMP = MARKETS.find(({ symbol }) => symbol === "PUMP")!.objectId;
const signal = AbortSignal.timeout(10_000);

/** Parchment's answers of 27 December 2026, cut to one market and one position. */
const market = {
  marketId: PUMP, symbol: "PUMP", status: "1n", enabled: true, delisted: false, opensPaused: false, closesPaused: false, oracleKilled: false, paramsStale: false, sessionState: null, sessionEndsAtMs: null,
  execFee: "5000n", openTakerFeeBps: "0n", winFeeBps: "300n", longOi: "0n", shortOi: "49750000n", maxLongOi: "25000000000n", maxShortOi: "25000000000n",
  longLockedExposure: "0n", shortLockedExposure: "49750000n", maxLongExposure: "10000000000000n", maxShortExposure: "10000000000000n",
  impact: { closeFeePpm: "40n", deadbandPpm: "20n", sizeCostFreeSkew: "2500000000n", sizeCostSkewScale: "75000000000000n", sizeCostMaxPpm: "500n", winCurveCPpm: "273n" },
  risk: { bustBufferWad: "750000000000000n", minLeverage: "50n", maxLeverage: "600n", minMargin: "900000n", minNotional: "45000000n", maxPositionNotional: "10000000000n", maxTxNotional: "10000000000n", maxAccountNotional: "1250000000000n" },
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
  "/positions/18415": { position: { positionId: "18415n", margin: "9995000n", status: "closed" } },
  [`/orders/${ORDER}`]: { order: { orderId: ORDER, accountId: ACCOUNT, marketId: PUMP, kind: "close", positionId: "18415n", status: "filled", requestedMs: `${NOW}n`, finalDigest: "final" as string | null } },
};

/** A wallet with one account, the events of the real close of position 18415, and of a real half close by the same account. */
const REQUEST = "ncsgYp+/9GNh5CGh4AiHngmDbM98EWkyXHaDI/YVi7cGknhaFrYPdGl1v3vv3KWd4TZf4SWw6msPb/hjTZvL6dS1y4lZQp6lgKa+yApjQPsf6XNQqNZUpPk6EWLFrDohQyVoSm9yES+uhRlisWJFyw/ewV7uF6pUqTbrSyWqazeKvKhr/2BMgHeZHU177bLUb4WVdIVISScFRLf2jbNjpAEBAAAAAAAAAAAAAAAAAAAAAO9HAAAAAAAAgKhfvDPXpMRVAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACIEwAAAAAAACj9hrmiAQAAOCSHuaIBAAA4JIe5ogEAAMA3h7miAQAAAAAAAAAAAAA=";
const CLOSED = "70cAAAAAAAAGknhaFrYPdGl1v3vv3KWd4TZf4SWw6msPb/hjTZvL6YJPFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==";
const FINAL = "ncsgYp+/9GNh5CGh4AiHngmDbM98EWkyXHaDI/YVi7cGknhaFrYPdGl1v3vv3KWd4TZf4SWw6msPb/hjTZvL6dS1y4lZQp6lgKa+yApjQPsf6XNQqNZUpPk6EWLFrDohiryoa/9gTIB3mR1Ne+2y1G+FlXSFSEknBUS39o2zY6QBAO9HAAAAAAAAAHR2STZUntlVAAAAAAAAAGgIh7miAQAAAAAAAAAAAACIEwAAAAAAADkJh7miAQAAEj5FAN41vLwn+ruuBHK5qtx0jrhZsp/iwSk1hsNojMYAAAAAAAAAAA==";
const PART = "TkYAAAAAAAAGknhaFrYPdGl1v3vv3KWd4TZf4SWw6msPb/hjTZvL6UYl1YR7HL4yYpaw/PNB0ewmYyhb2bLJ/bsYxCKSMpYCAOC7KW9vFwgAAAAAAAAAAHxufQEAAAAAiA19CQIAAACIDX0JAgAAAHxufQEAAAAAiA19CQIAAACIDX0JAgAAADTdOAAAAAAAcNExAAAAAAAAAAAAAAAAAADsP68BAAAAAA==";
const FEES = "vjxdLQZsjsBLTygPq3xWD3je/5HHq8vbOKdQt5fCnIIGknhaFrYPdGl1v3vv3KWd4TZf4SWw6msPb/hjTZvL6e9HAAAAAAAAAAAAAAAAAAAAAAAAAAAAAG6GAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAboYBAAAAAAA=";
/** The same event with other bytes from `at` on. */
const changed = (bytes: string, at: number, ...to: number[]) => { const copy = Buffer.from(bytes, "base64"); copy.set(to, at); return copy.toString("base64"); };
const event = (name: string, bytes: string, from = EVENTS) => ({ eventType: `${from}::Event<${from}::${name}>`, bcs: Buffer.from(bytes, "base64") });
const sent: Readonly<Record<string, readonly object[]>> = {
  request: [event("OrderRequestedEventV1", REQUEST)], final: [event("CloseFeesEventV2", FEES), event("ClosePositionEventV1", CLOSED), event("OrderFinalizedEventV1", FINAL)], copy: [event("OrderFinalizedEventV1", FINAL, `0x${"66".repeat(32)}::events`)],
  part: [{ eventType: PARTIAL_CLOSE_EVENT, bcs: Buffer.from(changed(changed(PART, 0, 0xef, 0x47), 152, 1), "base64") }, event("OrderFinalizedEventV1", FINAL)],
  session: [event("OrderFinalizedEventV1", changed(FINAL, 129, 13))], sessionOpen: [event("OrderFinalizedEventV1", changed(FINAL, 128, 0, 13))],
  liquidated: [event("OrderFinalizedEventV1", changed(FINAL, 129, 1))], gone: [event("OrderFinalizedEventV1", changed(FINAL, 129, 10))], unfilled: [event("OrderFinalizedEventV1", changed(FINAL, 129, 2))],
  // An opening request whose 9,995,000 of margin came back.
  unfilledOpen: [event("OrderFinalizedEventV1", changed(changed(FINAL, 128, 0, 2), 162, 0x78, 0x83, 0x98, 0))], other: [],
  declined: [event("OrderFinalizedEventV1", changed(FINAL, 129, 16))], unheardOf: [event("OrderFinalizedEventV1", changed(FINAL, 129, 17))],
};
const balances = new Map([[ACCOUNT, 21_580_000n]]);
const ended = new Map<string, "notFound" | "unknown">();
const unread = new Set<string>();
const client = {
  core: {
    listOwnedObjects: async ({ owner }: { owner: string }) => ({ objects: [{ objectId: CAP, content: bcs.struct("Cap", { id: bcs.Address, account: bcs.Address }).serialize({ id: CAP, account: owner === TRADER ? TRADERS : ACCOUNT }).toBytes() }], hasNextPage: false }),
    getObjects: async ({ objectIds }: { objectIds: string[] }) => ({ objects: objectIds.filter((objectId) => !unread.has(objectId)).map((objectId) => (ended.has(objectId) ? new ObjectError(ended.get(objectId)!, "", { reason: ended.get(objectId)! }) : { objectId, owner: { $kind: "Shared", Shared: { initialSharedVersion: "1200000000" } } })) }),
    getDynamicField: async ({ parentId, name }: { parentId: string; name: { bcs: Uint8Array } }) => {
      const free = parentId === FREE_BALANCES ? balances.get(bcs.Address.parse(name.bcs)) : undefined;
      if (free === undefined) throw new ObjectError("notFound", "", { reason: "notFound" });
      return { dynamicField: { value: { bcs: bcs.u64().serialize(free).toBytes() } } };
    },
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
const LONG: OpenAsk = { owner: OWNER, accountId: null, marketId: PUMP, isLong: true, leverage: 100, spend: 10_000_000n, listedFee: { partner: 7, most: 100, per: 10_000, of: "profit" } };

test("off by default: nobody opens, and everybody can still close and take the money back", async () => {
  const off = venue({});
  assert.deepEqual(await off.quoteOpen(LONG, signal), { refused: "off" });

  const close = await off.quoteClose(OWNER, 18_416n, 10_000);
  assert.ok("close" in close);
  // Parchment's own preview for this position and price, less the 0.005 of the request.
  assert.equal(close.result?.returns, 765_549n - 5_000n);
  assert.deepEqual(names(await off.buildClose(OWNER, close, signal)), ["assert_exec_fee_at_most", "zero", "request_close"]);

  const back = await off.quoteWithdraw(OWNER, ACCOUNT, signal);
  assert.deepEqual(back, { accountId: ACCOUNT, atoms: 21_580_000n });
  assert.deepEqual(names(await off.buildWithdraw(OWNER, back, signal)), ["withdraw"]);
});

test("an offer says what can be lost, what can be won, and where everything is gone", async () => {
  const on = venue({ open: true });
  const quote = await on.quoteOpen(LONG, signal);
  assert.ok("open" in quote);
  assert.equal(quote.open.marginAtoms + quote.open.execFeeAtoms, 10_000_000n);
  assert.equal(quote.size, 999_500_000n);
  assert.equal(quote.liquidation.distanceBps, 92);
  // 20 times the margin, less 3%, the close fee and the request's 0.005, and the margin back.
  assert.equal(quote.mostReturned, 9_995_000n + 199_900_000n - 5_997_000n - 39_980n - 5_000n);
  assert.equal(quote.priceLimit, "none");
  assert.deepEqual(names(await on.buildOpen(OWNER, quote, signal)), ["deposit", "assert_exec_fee_at_most", "zero", "request_open"]);
  const fee = { id: 7, feeBps: 100 };
  const charged = await venue({ open: true, builder: { ...fee, newTrades: true } }).quoteOpen(LONG, signal);
  assert.ok("open" in charged);
  // Blast's 1% is on the whole 199.90.
  assert.equal("open" in charged && charged.mostReturned, quote.mostReturned - 1_999_000n);
  assert.deepEqual(await venue({ open: true, builder: { ...fee, newTrades: false } }).buildOpen(OWNER, charged, signal), { refused: "quote_changed" });
  for (const other of [{ partner: null }, { partner: 8 }, { most: 99 }]) {
    const free = await venue({ open: true, builder: { ...fee, newTrades: true } }).quoteOpen({ ...LONG, listedFee: { ...LONG.listedFee, ...other } }, signal);
    assert.ok("open" in free);
    assert.equal(free.open.builder, null, "the phone would refuse a fee that its list doesn't have");
    assert.deepEqual(names(await venue({ open: true, builder: { ...fee, newTrades: true } }).buildOpen(OWNER, free, signal)), ["deposit", "assert_exec_fee_at_most", "zero", "request_open"]);
  }
  const heavy = venue({ open: true }, (given) => { (given[`/accounts/${OWNER}`] as Accounts).accounts[0]!.openNotional = "1249500000000n"; });
  assert.deepEqual(await heavy.buildOpen(OWNER, quote, signal), { refused: "too_large" });
});

test("no offer for a trade that Parchment would refuse, or could stop filling", async () => {
  const refused = async (change: (given: typeof answers) => void, ask: Partial<typeof LONG> = {}) => {
    const quote = await venue({ open: true }, change).quoteOpen({ ...LONG, ...ask }, signal);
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
  assert.equal(await refused((given) => { (given[`/accounts/${OWNER}`] as Accounts).accounts[0]!.openNotional = "1249500000000n"; }), "too_large");
});

test("a part closes only while both parts are large enough, and one close runs at a time", async () => {
  const large = venue({}, (given) => { Object.assign((given[`/accounts/${OWNER}/positions`] as { positions: object[] }).positions[0]!, { margin: "1990000n", notional: "99500000n", winningExposure: "99500000n" }); });
  const held = (await large.positions(OWNER))[0]!;
  assert.equal(held.maxClosePartBps, 5_477);
  const half = await large.quoteClose(OWNER, 18_416n, 5_000);
  assert.ok("close" in half && half.close.shareBps === 5_000);
  assert.deepEqual(await large.quoteClose(OWNER, 18_416n, 5_478), { refused: "part_too_large", limits: { most_share_bps: 5_477 } });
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

test("a part closes everything once the price is at the liquidation price", async () => {
  const at = app({}, (given) => {
    given["/markets"].markets[0]!.price!.priceWad = "3453107025900000n";
    Object.assign((given[`/accounts/${OWNER}/positions`] as { positions: object[] }).positions[0]!, { margin: "1990000n", notional: "99500000n", winningExposure: "99500000n" });
  });
  const { shown, plan } = await price(at, "close", { ...HELD, share_bps: 5_000 });
  assert.deepEqual([shown.after, shown.liquidation, shown.size_usd, shown.closing?.returns_usd, shown.closing?.profit_usd], [null, null, "99.50", "0.00", "-2.00"]);
  assert.equal((plan?.close as { shareBps: number }).shareBps, 5_000);
});

test("the largest size is the last one that isn't refused", async () => {
  const largest = async (change: (given: typeof answers) => void, leverage = 100) => {
    const at = venue({ open: true }, change);
    const quote = await at.quoteOpen({ ...LONG, leverage }, signal);
    const most = "open" in quote ? quote.maxSize : quote.maxSize!;
    const spend = most / BigInt(leverage) + 5_000n;
    const [last, more] = [await at.quoteOpen({ ...LONG, leverage, spend }, signal), await at.quoteOpen({ ...LONG, leverage, spend: spend + 1n }, signal)];
    assert.ok("open" in last && last.size === most && "refused" in more && more.maxSize === most);
    return [most, more.refused];
  };
  assert.deepEqual(await largest(() => undefined), [10_000_000_000n, "too_large"]);
  assert.deepEqual(await largest((given) => { (given[`/accounts/${OWNER}`] as Accounts).accounts[0]!.openNotional = "1248000000000n"; }), [2_000_000_000n, "too_large"]);
  assert.deepEqual(await largest((given) => { given["/markets"].markets[0]!.risk!.maxTxNotional = "5000000000n"; }), [5_000_000_000n, "too_large"]);
  assert.deepEqual(await largest((given) => { given["/markets"].markets[0]!.maxLongOi = "3000000050n"; }), [3_000_000_000n, "market_full"]);
  assert.deepEqual(await largest((given) => { given["/markets"].markets[0]!.maxLongExposure = "2000000000n"; }), [2_000_000_000n, "market_full"]);
  // 20 times the margin has to fit in what is left for the wins of this side: 400,000,019 / 20.
  assert.deepEqual(await largest((given) => { given["/payout-cap"].sideBudget = "400000019n"; }), [2_000_000_000n, "market_full"]);
  // Far too much money names the least of all limits, not only the person's own.
  const tooMuch = await venue({ open: true }, (given) => { given["/payout-cap"].sideBudget = "400000019n"; }).quoteOpen({ ...LONG, leverage: 100, spend: 5_000_000_000n }, signal);
  assert.deepEqual(tooMuch, { refused: "too_large", most: 20_005_000n, maxSize: 2_000_000_000n });
  // Less than the smallest position is nothing.
  const full = await venue({ open: true }, (given) => { given["/markets"].markets[0]!.maxLongOi = "89000000n"; }).quoteOpen(LONG, signal);
  assert.deepEqual(full, { refused: "market_full", maxSize: 0n });
  assert.deepEqual((await venue({}).markets())[0]?.mostNew, { long: 10_000_000_000n, short: 10_000_000_000n });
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
  assert.equal((await down(NOW).orderEnd("request", signal, "unfilled"))?.takenBack, true);
  ended.set(ORDER, "unknown");
  await assert.rejects(down(NOW).buildCancel(TRADER, "request", signal), ObjectError);
  unread.add(ORDER);
  await assert.rejects(down(NOW).buildCancel(TRADER, "request", signal), /could not be read/);
  unread.clear();
  ended.set(ORDER, "notFound");
  assert.deepEqual(await down(NOW).buildCancel(TRADER, "request", signal), { refused: "order_ended" });
});

test("only Parchment's own event on Sui ends an order", async () => {
  const chain = createParchmentChain(() => client);
  const order = await chain.orderOf("request", signal);
  assert.equal(order!.orderId, ORDER);
  assert.deepEqual(await chain.end(order!.orderId, "final", signal), { end: "filled", positionId: 18_415n, priceWad: 1_583_654_309_810_000_000_000n, atMs: 1_798_408_964_409, kind: "close", closed: "all", refund: 0n, fee: 5_000n, money: { win: 0n, lost: 1_331_074n + 99_950n, margin: null, queued: false } });
  assert.equal(await chain.end(order!.orderId, "copy", signal), null);
  assert.equal(await chain.end(ACCOUNT, "final", signal), null);
  const ends = await Promise.all(["part", "session", "sessionOpen"].map(async (digest) => { const end = await chain.end(ORDER, digest, signal); return [end?.end, end?.closed, end?.money?.queued]; }));
  assert.deepEqual(ends, [["filled", "part", true], ["session_closed", null, undefined], ["not_filled", null, undefined]]);
  assert.equal((await chain.end(ORDER, "declined", signal))?.end, "not_filled");
  await assert.rejects(chain.end(ORDER, "unheardOf", signal), /nobody here knows/, "an end from a newer contract is not a guess");
});

const caller: PerpCaller = { accountId: "person", wallet: { chain: "sui", walletId: "w", address: OWNER }, listedFee: LONG.listedFee, signal };
const app = (settings: object = { open: true }, change?: (given: typeof answers) => void) => createParchmentVenue(venue(settings, change));
type Name = "open" | "increase" | "close" | "withdraw";
const price = (at: ReturnType<typeof app>, action: Name, ask: object) => at.actions[action]!.price(caller, { action, ...ask });
/** What a plan builds after it went through JSON, as in the database. */
async function made(at: ReturnType<typeof app>, action: Name, plan: PerpPlan | null) {
  const built = await at.actions[action]!.build({ sender: OWNER, orderId: "o", signal }, JSON.parse(JSON.stringify(plan)));
  return "transaction" in built ? built.transaction.getData() : built;
}
const ASK = { market_id: `parchment:${PUMP}`, direction: "long", spend_usd: "10", leverage: 100 };
const HELD = { position_id: "parchment:18416" };
const MINE = { account: { objectId: ACCOUNT, initialSharedVersion: 1_200_000_000 }, cap: CAP };
const TRADE = { market: MARKETS.find(({ symbol }) => symbol === "PUMP")!, marginAtoms: 9_995_000n, depositAtoms: 10_000_000n, execFeeAtoms: 5_000n, builder: null };

test("the app offers only what Parchment can do, and each stored plan builds its own trade", async () => {
  const at = app();
  assert.deepEqual(Object.keys(at.actions), ["open", "increase", "close", "withdraw"]);

  const opened = await price(at, "open", ASK);
  assert.deepEqual([opened.refusal, opened.spend, opened.least, opened.shown.price_limit, opened.shown.setup_needed], [null, 10_000_000n, 0n, "none", false]);
  assert.deepEqual([opened.shown.most_you_can_lose_usd, opened.shown.max_payout_usd, opened.shown.fees?.venue.usd, opened.shown.liquidation?.distance_bps], ["10.00", "203.85", "0.01", 92]);
  assert.deepEqual(await made(at, "open", opened.plan), openTransaction(OWNER, PACKAGES, MINE, { ...TRADE, isLong: true, leverage: 100n }, false).getData());
  // The account that the price named is not the wallet's any more, so nothing is built in another one.
  assert.deepEqual(await made(at, "open", { ...opened.plan, accountId: null }), { refused: "price_changed" });

  const second = await price(at, "increase", { ...HELD, spend_usd: "10" });
  assert.deepEqual([second.shown.direction, second.shown.leverage, second.shown.after?.margin_usd, second.shown.most_you_can_lose_usd], ["short", 50, "9.99", "10.00"]);
  assert.deepEqual(await made(at, "increase", second.plan), openTransaction(OWNER, PACKAGES, MINE, { ...TRADE, isLong: false, leverage: 50n }, false).getData());

  const closed = await price(at, "close", { ...HELD, share_bps: 10_000 });
  assert.deepEqual([closed.shown.closing?.returns_usd, closed.shown.closing?.profit_usd, closed.shown.closing?.least_returns_usd, closed.shown.after, closed.least], ["0.76", "-0.24", null, null, 0n]);
  assert.deepEqual(await made(at, "close", closed.plan), closeTransaction(OWNER, PACKAGES, MINE, { market: TRADE.market, positionId: 18_416n, shareBps: 10_000, execFeeAtoms: 5_000n }, false).getData());

  const back = await price(at, "withdraw", { account_id: ACCOUNT });
  assert.deepEqual([back.least, back.shown.returns_usd], [21_580_000n, "21.58"]);
  assert.deepEqual(await made(at, "withdraw", back.plan), withdrawTransaction(OWNER, PACKAGES, MINE, 21_580_000n).getData());
  assert.deepEqual(await at.accounts(OWNER, signal), [{ accountId: ACCOUNT, keyId: CAP, number: null, initialSharedVersion: "1200000000" }]);
});

test("every trade that opens with Blast's fee says what it allows", async () => {
  const at = app({ open: true, builder: { id: 7, feeBps: 100, newTrades: true } });
  for (const priced of [await price(at, "open", ASK), await price(at, "increase", { ...HELD, spend_usd: "10" })]) {
    assert.deepEqual([priced.shown.allows_fee_bps, priced.shown.exact?.fee], [100, { partner: 7, bps: 100, allows: 100 }]);
  }
});

test("a refusal has the app's own word, and the limit where there is one", async () => {
  const refusal = async (ask: object, action: Name = "open", at = app()) => (await price(at, action, action === "open" ? { ...ASK, ...ask } : ask)).refusal;
  assert.deepEqual(await refusal({}, "open", app({})), { code: "perps_off" });
  assert.deepEqual(await refusal({ stop_loss_usd: "0.003" }), { code: "stop_off" });
  assert.deepEqual(await refusal({ leverage: 601 }), { code: "perps_leverage", least_leverage: 50, most_leverage: 600 });
  assert.deepEqual(await refusal({ spend_usd: "0.5" }), { code: "too_small", least_usd: "0.91" });
  assert.equal(await refusal({ spend_usd: "0.91" }), null);
  assert.deepEqual(await refusal({ spend_usd: "200" }), { code: "too_large", most_usd: "100.00", max_size_usd: "10000.00" });
  assert.equal(await refusal({ spend_usd: "100" }), null);
  assert.deepEqual(await refusal({ market_id: `parchment:0x${"99".repeat(32)}` }), { code: "market_closed" });
  assert.deepEqual(await refusal({ position_id: "parchment:1", share_bps: 10_000 }, "close"), { code: "already_gone" });
  assert.deepEqual(await refusal({ ...HELD, share_bps: 5_000 }, "close"), { code: "part_too_large", most_share_bps: 954 });
  assert.deepEqual(await refusal({ account_id: `0x${"99".repeat(32)}` }, "withdraw"), { code: "already_gone" });
});

test("every end says what happened to the money", async () => {
  const end = (last: string | null, takeBack: string | null = null) => app({}, (given) => { Object.assign((given[`/orders/${ORDER}`] as { order: object }).order, { finalDigest: last }); }).requests!.end("request", takeBack, signal);
  const POSITION = "parchment:18415";
  assert.equal(await end(null), null);
  // The account's free money on Sui rose by exactly 8,563,976 in this transaction. The request's fee had left it before.
  assert.deepEqual(await end("final"), { end: "filled", positionId: POSITION, closing: { profit_usd: "-1.44", returns_usd: "8.55", waiting_payout_usd: "0.00" }, returnedUsd: null });
  // 24,997,500 of margin and a win of 3,264,880, which waits here.
  assert.deepEqual((await end("part"))?.closing, { profit_usd: "3.25", returns_usd: "24.99", waiting_payout_usd: "3.26" });
  assert.deepEqual((await end("liquidated"))?.closing, { profit_usd: "-10.00", returns_usd: "0.00", waiting_payout_usd: "0.00" });
  assert.equal((await venue({}).orderEnd("request", signal, "liquidated"))?.paid?.profit, -9_995_000n - 5_000n);
  assert.deepEqual(await end("gone"), { end: "filled", positionId: POSITION, closing: null, returnedUsd: null });
  assert.deepEqual(await end("session"), { end: "not_filled", positionId: POSITION, closing: null, returnedUsd: "0.00" });
  assert.deepEqual(await end("unfilledOpen"), { end: "not_filled", positionId: null, closing: null, returnedUsd: "9.99" });
  assert.deepEqual(await end(null, "unfilled"), { end: "taken_back", positionId: POSITION, closing: null, returnedUsd: "0.00" });
  // Parchment names an end that Sui doesn't show, or still lists the position as open: neither is an answer.
  await assert.rejects(end("copy"));
  await assert.rejects(app({}, (given) => { given["/positions/18415"].position.status = "open"; }).requests!.end("request", null, signal));
  // Parchment was first: the way out changed nothing.
  assert.equal((await end("final", "other"))?.end, "filled");
  await assert.rejects(app({}, (given) => { delete (given as Record<string, unknown>)["/positions/18415"]; }).requests!.end("request", null, signal));
  await assert.rejects(app().requests!.end("other", null, signal));
});

test("what a close left in the account goes to its owner, and to nobody else", async () => {
  const { requests } = app({});
  balances.set(TRADERS, 159_650_243n);
  const back = await requests!.buildReturn({ sender: TRADER, digest: "request", signal });
  assert.ok("transaction" in back);
  assert.deepEqual([back.atoms, names(back.transaction)], [159_650_243n, ["withdraw"]]);
  balances.delete(TRADERS);
  assert.deepEqual(await requests!.buildReturn({ sender: TRADER, digest: "request", signal }), { refused: "balance_changed" });
  assert.deepEqual(await requests!.buildReturn({ sender: OWNER, digest: "request", signal }), { refused: "balance_changed" });
  assert.equal(await requests!.takeBackFromMs("request", signal), 1_798_408_971_320);
  assert.equal(await requests!.takeBackFromMs("other", signal), null);
});
