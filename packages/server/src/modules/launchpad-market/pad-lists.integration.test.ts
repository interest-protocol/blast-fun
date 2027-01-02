import assert from "node:assert/strict";
import test from "node:test";

import { createPool } from "@blast/core/modules/database/pool.ts";
import type { SavedPads } from "@blast/core/modules/launchpad-contract/pad-cards.ts";

import { launchId, savedPads } from "../../../test/fixtures/modules/launchpad-market/saved-pads.ts";
import { createPadLists, padListQuery } from "./pad-lists.ts";

/**
 * blast-infra's own SQL over the same saved coins: `served` in its `src/committed_reads/cards_tests.rs`, and `page`,
 * `Order::keys` and `with_progress` in `src/committed_reads/pads.rs`. Its figures, its rounding and its order are PostgreSQL's.
 */
const TODAY = `
WITH cards AS MATERIALIZED (SELECT value AS k FROM jsonb_array_elements($2::jsonb)),
c AS MATERIALIZED (
  SELECT k, k->>'launch_id' AS launch_id, k->>'pad' AS pad, k->>'coin_type' AS coin_type, k->>'name' AS name, k->>'symbol' AS symbol,
    (k->>'launched_ms')::bigint AS launched_ms, (k->>'graduated_ms')::bigint AS graduated_ms, (k->>'price')::numeric AS price,
    (k->>'decimals')::int AS decimals, (k->'quote'->>'decimals')::int AS quote_decimals,
    ($3::jsonb->(k->'quote'->>'coin_type')->>'usd')::numeric AS usd, ($3::jsonb->(k->'quote'->>'coin_type')->>'usd_day_ago')::numeric AS usd_day_ago,
    CASE WHEN (k->'windows'->'24h'->>'buys')::int + (k->'windows'->'24h'->>'sells')::int > 0 THEN (k->'windows'->'24h'->>'volume')::numeric END AS day_volume
  FROM cards),
listed AS (
  SELECT c.*, (CASE $4
      WHEN 'new' THEN CASE WHEN $5 = 'graduated' THEN graduated_ms ELSE launched_ms END
      WHEN 'active' THEN (k->>'last_trade_ms')::bigint
      WHEN 'volume' THEN day_volume * usd / power(10::numeric, quote_decimals)
      ELSE CASE WHEN graduated_ms IS NULL AND (k->>'target')::numeric > 0
        THEN least(div(greatest((k->>'raised')::numeric, 0) * 1000000000000000000, (k->>'target')::numeric), 1000000000000000000) END
    END)::numeric AS key,
    CASE WHEN $8::text IS NULL OR lower(normalize(symbol, NFKC)) = lower(normalize($8, NFKC)) THEN 0
      WHEN starts_with(lower(normalize(symbol, NFKC)), lower(normalize($8, NFKC))) THEN 1 ELSE 2 END AS fit
  FROM c
  WHERE ($6::text IS NULL OR pad = $6) AND ($9::text[] IS NULL OR coin_type = ANY($9))
    AND ($5::text IS NULL OR (graduated_ms IS NOT NULL) = ($5 = 'graduated'))
    AND ($7::text[] IS NULL OR graduated_ms IS NOT NULL OR pad = 'blast' OR pad = ANY($7))
    AND ($8 IS NULL OR position(lower(normalize($8, NFKC)) IN lower(normalize(name, NFKC))) > 0
      OR position(lower(normalize($8, NFKC)) IN lower(normalize(symbol, NFKC))) > 0
      OR lower(coin_type) = lower($8) OR launch_id = lower($8)
      OR ($8 ~* '^0x[0-9a-f]{64}$' AND starts_with(lower(coin_type), lower($8) || '::')))),
placed AS (SELECT *, row_number() OVER (ORDER BY fit, key DESC NULLS LAST, launched_ms DESC, launch_id) AS place FROM listed)
SELECT fit || '-' || coalesce(key::text, '') || '-' || launched_ms || '-' || launch_id AS cursor,
  (k - '{valued_supply,price_day_ago,closes,next_ms}'::text[]) || jsonb_build_object(
    'quote', k->'quote' || jsonb_build_object('usd_price', usd::text),
    'price_usd', trim_scale(trunc(price * usd * power(10::numeric, decimals - quote_decimals), 36))::text,
    'price_usd_day_ago', trim_scale(trunc((k->>'price_day_ago')::numeric * (usd_day_ago * power(10::numeric, decimals - quote_decimals)), 36))::text,
    'market_cap_usd', round(price * (usd * power(10::numeric, decimals - quote_decimals)) * (k->>'valued_supply')::numeric / power(10::numeric, decimals), 2)::text,
    'windows', (SELECT jsonb_object_agg(w.key, w.value || jsonb_build_object('volume_usd',
        round((w.value->>'volume')::numeric * usd / power(10::numeric, quote_decimals), 2)::text)) FROM jsonb_each(k->'windows') w),
    'liquidity', k->'liquidity' || jsonb_build_object('usd', round(((k->'liquidity'->>'quote')::numeric
        + CASE WHEN graduated_ms IS NULL THEN 0 ELSE coalesce((k->'liquidity'->>'coin')::numeric * price, 0) END) * usd / power(10::numeric, quote_decimals), 2)::text),
    'progress_bps', CASE WHEN graduated_ms IS NULL AND (k->>'target')::numeric > 0 AND (k->>'raised')::numeric >= 0
      THEN least(div((k->>'raised')::numeric * 10000, (k->>'target')::numeric), 10000) END,
    'price_usd_line', (SELECT jsonb_agg(close.value->1 ORDER BY s.n) FROM generate_series($1::bigint / 2700000 - 32, $1::bigint / 2700000) s(n)
      LEFT JOIN jsonb_array_elements(k->'closes') close ON (close.value->>0)::bigint / 2700000 = s.n)) AS body
FROM placed ORDER BY place`;

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const skip = databaseUrl ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
type Row = Readonly<{ cursor: string; body: Readonly<Record<string, unknown>> }>;

test("every list, filter, order, page and figure is what blast-infra's SQL says", { skip }, async (t) => {
  const pool = createPool(databaseUrl!, { max: 4 });
  t.after(() => pool.end());
  async function today({ pads, blast, pads_timestamp_ms: nowMs }: SavedPads, values: ReadonlyMap<string, string>): Promise<readonly Row[]> {
    const list = (name: string) => values.get(name)?.split(",") ?? null;
    const named = list("coin_types") ?? list("coin_type");
    const { rows } = await pool.query<Row>(TODAY, [
      nowMs, JSON.stringify([...pads.cards, ...blast.cards]), JSON.stringify(Object.fromEntries(pads.rates)), values.get("sort") ?? "new",
      values.get("status") ?? null, values.get("pad") ?? null, named ? null : list("ungraduated"), values.get("q") ?? null, named,
    ]);
    return rows;
  }
  const saved = savedPads(7, 400);
  const lists = createPadLists(saved);
  const types = saved.pads.cards.slice(0, 9).map((card) => card.coin_type);
  const filters: readonly Readonly<Record<string, string>>[] = [
    {}, { pad: "suipump" }, { pad: "blast" }, { pad: "nobody" }, { status: "bonding" }, { status: "graduated" }, { ungraduated: "blast" }, { ungraduated: "suipump,popular" },
    { status: "bonding", ungraduated: "popular" }, { coin_type: types[0]!, ungraduated: "blast" }, { coin_types: types.join(",") },
    ...["moon", "MOON", "İ", "i", "ς", "σοφος", "fi", "ss", "50%", "_", "🚀", "幣", "g m", launchId(3), launchId(3).replace("0x", "0X"), types[0]!, types[0]!.toUpperCase()].map((q) => ({ q })),
    { q: "o", pad: "popular", status: "graduated" },
  ];
  let compared = 0;
  await Promise.all(["new", "volume", "active", "graduation"].flatMap((sort) => filters.map(async (filter) => {
    const label = JSON.stringify({ sort, ...filter });
    const values = new Map(Object.entries({ sort, ...filter, line: "1", limit: "100" }));
    const all = await today(saved, values);
    const read: unknown[] = [];
    for (let offset: number | null = 0; offset !== null;) {
      const page = lists.page(padListQuery(new Map([...values, ["offset", String(offset)]])));
      read.push(...page.coins);
      const end: number = offset + 100;
      assert.equal(page.next_offset, end < all.length ? end : null, label);
      assert.equal(page.next_cursor, sort === "graduation" && end < all.length ? all[end - 1]!.cursor : null, label);
      offset = page.next_offset;
    }
    assert.deepEqual(read, all.map(({ body }) => body), label);
    compared += read.length;
    if (sort !== "graduation") return;
    // The same list again, each page from the last one's cursor.
    const followed: string[] = [];
    for (let cursor: string | null | undefined; cursor !== null;) {
      const page = lists.page(padListQuery(new Map([...values, ["limit", "7"], ...(cursor ? [["cursor", cursor] as const] : [])])));
      followed.push(...page.coins.map((coin) => coin.launch_id));
      if (cursor) assert.equal(page.next_offset, null, label);
      cursor = page.next_cursor;
    }
    assert.deepEqual(followed, all.map(({ body }) => body["launch_id"]), label);
  })));
  assert.ok(compared > 5_000, String(compared));
});

test("a letter is small where PostgreSQL says so", { skip }, async (t) => {
  const pool = createPool(databaseUrl!, { max: 1 });
  t.after(() => pool.end());
  const { rows } = await pool.query<{ letter: string; small: string }>(
    `SELECT l AS letter, lower(normalize(l, NFKC)) AS small FROM (SELECT chr(n) AS l FROM generate_series(33, 131071) n WHERE n NOT BETWEEN 55296 AND 57343) x
     WHERE lower(normalize(l, NFKC)) <> l`);
  const { pads, ...base } = savedPads(1, 2);
  // Only the symbol itself has the best fit, so it is the same as PostgreSQL's small letter, no more and no less.
  const fitOf = (symbol: string, search: string) => createPadLists({ ...base, blast: { ...pads, cards: [] }, pads: { ...pads, cards: [{ ...pads.cards[0]!, name: null, symbol }] } })
    .whole({ ...padListQuery(new Map()), search })[0]?.place.slice(0, 1);
  const wrong = rows.filter(({ letter, small }) => fitOf(letter, small) !== "0" || fitOf(`${letter}x`, small) !== "1" || fitOf("x0", small) === "0");
  assert.ok(rows.length > 1_000, String(rows.length));
  assert.deepEqual(wrong.map(({ letter, small }) => `${letter.codePointAt(0)!.toString(16)}>${small}`), []);
});
