import assert from "node:assert/strict";
import test from "node:test";
import { parseTradeTraderRequest, parseTraderProfilesRequest, tradeTraderPath, traderProfilesPath } from "./trader-profiles.ts";
const trader = { address: `0x${"a".repeat(64)}`, timestampMs: 10 };
const parse = (rows: unknown) => parseTraderProfilesRequest(new URL(`https://blast.fun/api?traders=${encodeURIComponent(JSON.stringify(rows))}`), 20);
const people = (count: number) => Array.from({ length: count }, (_, index) => ({ address: `0x${index.toString(16).padStart(64, "0")}`, timestampMs: 10 }));
test("trader lookups bound input and preserve separate trade times", () => {
  assert.deepEqual(parse([trader, trader, { ...trader, timestampMs: 11 }]), [trader, { ...trader, timestampMs: 11 }]);
  for (const rows of [[], people(21), people(5).map((one, index) => ({ ...one, position: `150:0:0:${index}` })), [{ ...trader, address: "0x1" }], [{ ...trader, timestampMs: 21 }], [{ ...trader, timestampMs: 1.5 }], [{ ...trader, extra: true }]]) assert.equal(parse(rows), null);
  assert.deepEqual(parseTraderProfilesRequest(new URL(traderProfilesPath([trader]), "https://blast.fun"), 20), [trader]);
  for (const count of [4, 20]) assert.deepEqual(parseTraderProfilesRequest(new URL(traderProfilesPath(people(count)), "https://blast.fun"), 20), people(count));
  const sold = people(20).map((one, index) => index < 4 ? { ...one, position: `150:0:0:${index}` } : one);
  assert.deepEqual(parse(sold), sold, "four sell results at most, as before");
  for (const query of ["", "?traders=oops", "?traders=[]&traders=[]", "?traders=[]&extra=1"]) assert.equal(parseTraderProfilesRequest(new URL(`https://blast.fun/${query}`), 20), null);
});

/**
 * The bounds are the point of `ACTIVITY_ID_PATTERN` rather than reusing `EVENT_CURSOR`: each part is
 * read as a Postgres `bigint`, and `EVENT_CURSOR` allows twenty digits, where that overflows. Without
 * these cases, swapping one pattern for the other would pass every other assertion in the suite.
 */
test("a trade's URL is one spelling of four bounded numbers, and nothing else", () => {
  const parse = (path: string) => parseTradeTraderRequest(new URL(path, "https://blast.fun"));
  const id = "150:2:3:1";
  assert.equal(parse(tradeTraderPath(id)), id, "the path the client builds round-trips");
  assert.equal(tradeTraderPath(id), "/api/social/home/trade/150:2:3:1/trader", "spelled out, so one fill is one cache key");
  assert.equal(parse("/api/social/home/trade/0:0:0:0/trader"), "0:0:0:0", "the first row of the chain");
  // The sentinel slot for activity inferred from balance changes is u32::MAX, ten digits.
  assert.equal(parse("/api/social/home/trade/150:2:4294967295:0/trader"), "150:2:4294967295:0");

  const eighteen = "9".repeat(18);
  assert.equal(parse(`/api/social/home/trade/${eighteen}:0:0:0/trader`), `${eighteen}:0:0:0`, "the largest checkpoint that is still a bigint");
  for (const [bad, why] of [
    [`${"9".repeat(19)}:0:0:0`, "nineteen digits is where a bigint overflows"],
    [`${"9".repeat(20)}:0:0:0`, "and EVENT_CURSOR would have allowed twenty"],
    ["150:0:0:99999999999", "a slot is bounded too"],
    ["0150:2:3:1", "a leading zero is a second spelling of one number"],
    ["150%3A2%3A3%3A1", "and a percent-encoded colon a second spelling of one fill"],
    ["150:2:3", "three parts is not a row's key"],
    ["150:2:3:1:0", "nor five"],
    ["150:2:3:-1", "a part is never negative"],
    ["150:2:3:1.0", "nor fractional"],
    ["nope", "and a word is not a cursor at all"],
    [`0x${"a".repeat(64)}`, "least of all a wallet"],
  ] as const) assert.equal(parse(`/api/social/home/trade/${bad}/trader`), null, why);

  assert.equal(parse(`${tradeTraderPath(id)}?x=1`), null, "a query string would be a third cache key");
  assert.equal(parse("/api/social/home/trade//trader"), null, "an empty id");
  assert.equal(parse(`/api/social/home/trade/${id}`), null, "the suffix is required");
  assert.equal(parse("/api/social/home/trader-profiles"), null, "and the batch route is not this one");
});

test("return requests are explicit and preserve separate fills at one instant", () => {
  const first = { ...trader, position: "150:2:1:0" };
  const second = { ...trader, position: "150:2:2:0" };
  assert.deepEqual(parse([first, second, first]), [first, second]);
  assert.equal(parse([{ ...first, position: "150:2:1" }]), null);
  const url = new URL(tradeTraderPath(first.position, true), "https://blast.fun");
  assert.equal(url.search, "?return=1");
  assert.equal(parseTradeTraderRequest(url), first.position);
  url.searchParams.append("return", "1");
  assert.equal(parseTradeTraderRequest(url), null);
});
