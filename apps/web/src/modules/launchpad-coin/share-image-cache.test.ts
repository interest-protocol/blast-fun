import assert from "node:assert/strict";
import { test } from "node:test";
import { page, POPULATED } from "#web/test/fixtures/workspace/home-tabs-fixtures.ts";
import { readSharedPresaleCoin } from "#web/lib/backend-api/presale-coin.ts";
import { presaleCoinSubject, presaleCoinUnfurl } from "./share-image-cache.ts";

const luma = POPULATED.find((coin) => coin.symbol === "LUMA")!;
const asOf = Date.UTC(2026, 11, 26, 14, 30);

test("a presale's coin that trades states its market cap and holders as a graduated coin", () => {
  const { card, quoteType, complete } = presaleCoinUnfurl(luma, asOf);
  assert.deepEqual(card, {
    coinType: luma.coin_type, name: "Luma Labs", symbol: "LUMA", quote: { symbol: "SUI", glyph: true },
    cap: "$3.1M", holders: 880, stage: "graduated", progress: null, asOf,
  });
  assert.equal(quoteType, luma.quote.type);
  assert.equal(complete, true);
});

test("a picture without its market cap or holders is not kept for everyone", () => {
  assert.equal(presaleCoinUnfurl({ ...luma, mobile_market: undefined }, asOf).complete, false);
  assert.equal(presaleCoinUnfurl({ ...luma, holders: null }, asOf).complete, false);
});

test("the coin is read by its sale, with its market cap and no visitor; a failed read is an error, not a missing coin", async () => {
  const asked: URL[] = [];
  const relay = (status: number) => async (request: Request) => {
    asked.push(new URL(request.url));
    return Response.json({ ...page([luma]), missing: [] }, { status });
  };
  const from = (status: number) => ({ origin: "https://blast.test", headers: async () => new Headers(), relay: relay(status) });
  assert.deepEqual(await readSharedPresaleCoin(luma.presale_id!, from(200)), luma);
  await assert.rejects(readSharedPresaleCoin(luma.presale_id!, from(503)), /Coin read unavailable/);
  assert.equal(asked[0]!.pathname, "/api/social/home/coins");
  assert.equal(asked[0]!.searchParams.get("presale"), luma.presale_id);
  assert.equal(asked[0]!.searchParams.get("mobile_market"), "1");
});

test("every sale that moved to its pool gets the coin's picture, also where Blast cannot trade it; any other sale none", async () => {
  const subject = (coin: typeof luma | null) => presaleCoinSubject(luma.presale_id!, async () => coin);
  assert.equal((await subject({ ...luma, lifecycle: "migrated", tradable: false }))?.identity.coinType, luma.coin_type);
  for (const lifecycle of ["open", "funded", "cancelled"]) assert.equal(await subject({ ...luma, lifecycle }), null);
  assert.equal(await subject(null), null);
});
