import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { NOTIFICATION_UNREAD_CAP, type SocialNotificationUnreadNewest } from "@blast/core/modules/social/contracts/notifications.ts";
import {
  SIGNAL_MIN_USD,
  SIGNALS_WINDOW_DAYS,
  type SignalList,
  type SignalPerson,
  type SignalTrade,
  type SocialSignals,
} from "@blast/core/modules/social/contracts/signals.ts";
import { presalePhase, SHOWN_PRESALES } from "@blast/core/modules/social/read-model/chain-presales.ts";
import { tinyTradeSql, tradeUsdSql } from "@blast/core/modules/social/read-model/trade-size.ts";
import { settledAll } from "@blast/server/lib/settled-all.ts";
import { curveOf } from "../home/coins.ts";
import { LAUNCH_ROLES } from "../home/launch-roles.ts";
import { COIN_ROW, CURVE_THROUGH, encodeNotificationCursor, LAUNCH_COIN, LISTED_ROWS, READ_THROUGH, readNotificationsById, STILL_NAMED, type NotificationCursor } from "./store.ts";
import { UNSOLD_LEFTOVER } from "@blast/core/modules/social/read-model/trade-leftover.ts";

/**
 * The Signals page's read (contract in `contracts/signals.ts`): an account's
 * notifications of one window, grouped in PostgreSQL, so sixty buys of a coin
 * leave the database as one row and its people. The page and the bell share
 * `signalRows`, so both call the same thing a signal.
 *
 * The rules of the notification list hold here: a followed person is named
 * only while the naming rule names them, and test markets stay out. The list
 * checks them per row; a window holds up to `SCAN` rows, so here each coin,
 * sale and wallet is checked once.
 */

const WINDOW_MS = SIGNALS_WINDOW_DAYS * 86_400_000;
/**
 * The most notifications one read groups. A busier week's page ends sooner and
 * continues on the next one. The bell looks at the last this many unread to
 * arrive, whatever their age, so a poll never walks a backlog nobody reads:
 * only past that can the two count differently.
 */
const SCAN = 2_000;

/** The list a notification's signal is on (`SIGNAL_LISTS`). A payout first: it alone has neither coin nor sale, so no other list's key can be missing. */
const LIST = (row: string) => `CASE
        WHEN ${row}.kind = 'referral_paid' THEN 'payout'
        WHEN ${row}.kind = 'follow' AND ${COIN_ROW(row)} AND ${row}.data->>'action' IS NULL THEN CASE WHEN ${row}.data->>'side' = 'sell' THEN 'sell' ELSE 'buy' END
        WHEN ${row}.launch_id IS NOT NULL AND (${row}.kind IN ('fill', 'graduated') OR ${row}.data->>'action' = 'launch') THEN 'bonding'
        WHEN ${row}.presale_id IS NOT NULL AND NOT ${COIN_ROW(row)} THEN 'presale'
        ELSE 'move'
      END`;
/** A trade's dollars; null when they are unknown. */
const USD = (row: string) => `CASE WHEN ${row}.kind = 'follow' AND ${row}.data->>'usd' ~ '^[0-9]+(\\.[0-9]+)?$' THEN (${row}.data->>'usd')::numeric END`;

const COLUMNS = "n.notification_id, n.kind, n.presale_id, n.launch_id, n.actor_account_id, n.entry_id, n.occurred_at_ms, n.data";

/**
 * `scanned` (rows of `COLUMNS` and `fresh`) to `visible`: the rows the account
 * may see, each with the `signal` it belongs to. A trade belongs to its coin
 * and side, a launch, a near-bond and a bond to their coin, anything about a
 * sale to the sale, and the rest stands alone. A coin that began as a presale
 * trades like any other, under its sale's ID. `person` is the followed
 * account, or the wallet of a dev without a public one. The dev is known by
 * the coin, because the step that writes a curve trade first does not say.
 * `dev_sale` is a dev's or launcher's sale that says so: of those only the first
 * in an hour and larger ones are notified (`coin-actions.ts` in the workers).
 */
function signalRows(scanned: string): string {
  return `scanned AS MATERIALIZED (${scanned}
  ), blast_coins AS MATERIALIZED (
    SELECT n.launch_id AS coin_key, c.coin_type, c.name, c.symbol, c.icon_url, c.decimals, roles.dev, roles.launcher
    FROM (SELECT DISTINCT s.launch_id FROM scanned s WHERE s.launch_id IS NOT NULL) n
    CROSS JOIN LATERAL ${LAUNCH_COIN} c
    LEFT JOIN ${LAUNCH_ROLES} roles ON roles.coin_type = c.coin_type
    UNION ALL
    SELECT p.presale_id, p.sale_token, p.sale_name, coalesce(p.sale_symbol, split_part(p.sale_token, '::', 3)), p.sale_icon_url, p.sale_decimals, p.creator, p.creator
    FROM ${SHOWN_PRESALES} p WHERE p.presale_id IN (SELECT s.presale_id FROM scanned s)
  ), named AS MATERIALIZED (
    SELECT w.account_id, w.wallet, extract(epoch FROM greatest(actor.sharing_since, owner.linked_at)) * 1000 AS from_ms
    FROM (
      SELECT DISTINCT s.actor_account_id AS account_id, CASE WHEN ${COIN_ROW("s")} THEN coalesce(s.data->>'wallet', '') END AS wallet
      FROM scanned s WHERE s.actor_account_id IS NOT NULL
    ) w
    JOIN social_accounts actor ON actor.account_id = w.account_id AND actor.privacy = 'public' AND actor.sharing_since IS NOT NULL
    LEFT JOIN LATERAL (
      SELECT o.linked_at FROM social_wallet_owners o WHERE o.address = w.wallet AND o.account_id = w.account_id OFFSET 0
    ) owner ON TRUE
    WHERE w.wallet IS NULL OR owner.linked_at IS NOT NULL
  ), visible AS MATERIALIZED (
    SELECT s.*, l.coin_key, t.side, coalesce(s.actor_account_id::text, s.data->>'wallet') AS person,
      CASE
        WHEN s.data ? 'dev' THEN 'dev'
        WHEN s.data ? 'launcher' THEN 'launcher'
        WHEN s.data->>'wallet' = l.dev THEN 'dev'
        WHEN t.side = 'sell' AND s.data->>'wallet' = l.launcher THEN 'launcher'
      END AS role,
      coalesce(t.side = 'sell' AND s.data ?| ARRAY['dev', 'launcher'], false) AS dev_sale,
      ${USD("s")} AS usd,
      t.list || ':' || CASE WHEN t.list IN ('payout', 'move') THEN s.notification_id::text ELSE l.coin_key END AS signal
    FROM scanned s
    CROSS JOIN LATERAL (SELECT k.list, CASE WHEN k.list IN ('buy', 'sell') THEN k.list END AS side FROM (SELECT ${LIST("s")} AS list) k) t
    LEFT JOIN blast_coins l ON l.coin_key = coalesce(s.launch_id, s.presale_id)
    LEFT JOIN named ON named.account_id = s.actor_account_id
      AND named.wallet IS NOT DISTINCT FROM CASE WHEN ${COIN_ROW("s")} THEN coalesce(s.data->>'wallet', '') END
    WHERE (s.actor_account_id IS NULL OR s.occurred_at_ms >= named.from_ms)
      AND (s.kind = 'referral_paid' OR l.coin_key IS NOT NULL)
  )`;
}

/** A row that shows its signal whatever the others are worth. */
const SHOWS = "v.side IS NULL OR v.usd IS NULL";
/** Whether a signal's rows (all, or those of a `FILTER`) are worth showing: anything but trades known to total under `SIGNAL_MIN_USD`. */
const worth = (rows = "") =>
  `coalesce(bool_or(${SHOWS})${rows} OR coalesce(sum(v.usd)${rows}, 0) >= ${SIGNAL_MIN_USD}, false)`;

/** Where the trade `a` stands on the chain, to order it by, and the same of a notification of one (`a:<activity ID>`). */
const PLACE = "ARRAY[a.checkpoint, a.tx_slot, a.event_slot, a.part]::bigint[]";
const TOLD_PLACE = (row: string) => `string_to_array(substr(${row}.entry_id, 3), ':')::bigint[]`;

const COINS = "($4::boolean OR n.launch_id IS NULL)";
const BEFORE = "($2::bigint IS NULL OR (n.occurred_at_ms, n.notification_id) < ($2::bigint, $3::bigint))";

/** With `$6` bonding or presale: each coin's or sale's newest row of that list. Read once, for the page's start and its end. */
const NEWEST = `newest AS MATERIALIZED (
    SELECT DISTINCT ON (n.launch_id, n.presale_id) n.notification_id FROM ${LISTED_ROWS} AND ${COINS} AND ${LIST("n")} = $6
    ORDER BY n.launch_id, n.presale_id, n.occurred_at_ms DESC, n.notification_id DESC)`;
/**
 * With a list (`$6`), the rows that bring it one the pages before do not have: a trade that is worth showing by itself,
 * and of a coin's bonding or a sale only the newest, since the page shows each of those once. Trades that are worth a
 * row only together show on a page that another one opens, and are not offered by themselves.
 */
const OPENS = `($6::text IS NULL OR ${LIST("n")} = $6 AND CASE
    WHEN $6 IN ('buy', 'sell') THEN coalesce(${USD("n")} >= ${SIGNAL_MIN_USD}, true)
    WHEN $6 IN ('bonding', 'presale') THEN n.notification_id IN (SELECT newest.notification_id FROM newest)
    ELSE true
  END)`;

/**
 * The page: the last `SIGNALS_WINDOW_DAYS`, or that many days from the newest
 * row left when it is older, so no page opens empty. It starts and ends at rows
 * the account may see, so neither the page nor its cursor tells of a hidden one.
 * Like the bell, it calls nothing older than `SIGNALS_WINDOW_DAYS` new.
 */
const PAGE_SQL = `SELECT page.* FROM (WITH ${NEWEST}, ${signalRows(`
    SELECT ${COLUMNS}, (n.read_at IS NULL AND n.occurred_at_ms > $5::bigint - ${WINDOW_MS}
      AND n.notification_id > CASE WHEN n.launch_id IS NULL THEN ${READ_THROUGH} ELSE ${CURVE_THROUGH} END) AS fresh
    FROM social_notifications n
    CROSS JOIN (SELECT n.occurred_at_ms, n.notification_id FROM ${LISTED_ROWS} AND ${COINS} AND ${BEFORE} AND ${OPENS}
      ORDER BY n.occurred_at_ms DESC, n.notification_id DESC LIMIT 1) top
    WHERE n.account_id = $1 AND ${BEFORE} AND ${COINS} AND (n.occurred_at_ms, n.notification_id) <= (top.occurred_at_ms, top.notification_id)
      AND n.occurred_at_ms > CASE WHEN top.occurred_at_ms > $5::bigint - ${WINDOW_MS} THEN $5::bigint ELSE top.occurred_at_ms END - ${WINDOW_MS}
    ORDER BY n.occurred_at_ms DESC, n.notification_id DESC
    LIMIT ${SCAN}`)},
  facts AS MATERIALIZED ( -- Once: for each row of the page, "older" would read the account's notifications again.
    SELECT o.occurred_at_ms AS from_ms, o.notification_id AS from_id, (SELECT max(v.notification_id) FROM visible v) AS read_through,
      EXISTS (SELECT 1 FROM ${LISTED_ROWS} AND ${COINS} AND ${OPENS}
        AND (n.occurred_at_ms, n.notification_id) < (o.occurred_at_ms, o.notification_id)) AS older
    FROM (SELECT v.occurred_at_ms, v.notification_id FROM visible v ORDER BY v.occurred_at_ms, v.notification_id LIMIT 1) o
  ), told AS MATERIALIZED (
    SELECT v.signal, v.coin_key, v.data->>'wallet' AS wallet, v.person, v.actor_account_id, v.notification_id, v.occurred_at_ms, ${TOLD_PLACE("v")} AS place
    FROM visible v WHERE v.dev_sale
  ), runs AS (
    -- Each coin's first of them on this page, up to its next one on the pages before.
    SELECT f.*, n.until_ms, n.until_place
    FROM (SELECT DISTINCT ON (o.signal) o.signal, o.coin_key, o.notification_id, o.occurred_at_ms AS from_ms, o.place FROM told o ORDER BY o.signal, o.place) f
    LEFT JOIN LATERAL (
      SELECT n.occurred_at_ms AS until_ms, ${TOLD_PLACE("n")} AS until_place
      FROM social_notifications n LEFT JOIN social_accounts actor ON actor.account_id = n.actor_account_id
      WHERE n.account_id = $1 AND (n.occurred_at_ms, n.notification_id) >= ($2::bigint, $3::bigint) AND coalesce(n.launch_id, n.presale_id) = f.coin_key
        AND n.kind = 'follow' AND n.data->>'side' = 'sell' AND n.data ?| ARRAY['dev', 'launcher'] AND ${STILL_NAMED}
      ORDER BY n.occurred_at_ms, until_place LIMIT 1) n ON TRUE
  ), counted AS (
    -- One index probe a trade: the coins it moved, for the average price.
    SELECT v.signal, v.coin_key, v.side, v.person, v.actor_account_id, v.role, v.fresh, v.notification_id, v.occurred_at_ms, v.usd, a.coin_amount
    FROM visible v
    LEFT JOIN LATERAL (SELECT t.coin_amount FROM chain_read_v1.activity t
      WHERE v.side IS NOT NULL AND t.timestamp_ms = v.occurred_at_ms AND t.activity_id = substr(v.entry_id, 3) LIMIT 1) a ON TRUE
    UNION ALL
    -- What the dev and the launcher sold after the first sale the account was told of, and it was not. A wallet has the
    -- name it had at the last sale told before.
    SELECT f.signal, f.coin_key, 'sell', coalesce(w.person, a.actor), w.actor_account_id, CASE WHEN a.actor = l.dev THEN 'dev' ELSE 'launcher' END,
      false, f.notification_id, a.timestamp_ms, ${tradeUsdSql("a")}, a.coin_amount
    FROM runs f
    JOIN blast_coins l ON l.coin_key = f.coin_key
    JOIN chain_read_v1.activity a ON a.actor IN (l.dev, l.launcher) AND a.coin_type = l.coin_type AND a.kind = 'trade_sell'
      AND a.timestamp_ms >= f.from_ms AND (f.until_ms IS NULL OR a.timestamp_ms <= f.until_ms)
      AND ${PLACE} > f.place AND (f.until_place IS NULL OR ${PLACE} < f.until_place) AND NOT ${tinyTradeSql("a")} AND NOT ${UNSOLD_LEFTOVER}
    LEFT JOIN LATERAL (SELECT o.person, o.actor_account_id FROM told o
      WHERE o.signal = f.signal AND o.wallet = a.actor AND o.place < ${PLACE} ORDER BY o.place DESC LIMIT 1) w ON TRUE
    WHERE NOT EXISTS (SELECT 1 FROM social_notifications n WHERE n.account_id = $1 AND n.source_key = 'follow:' || a.activity_id)
  ), signals AS (
    SELECT v.signal, v.coin_key, v.side, v.actor_account_id, grouping(v.person) = 1 AS whole,
      count(*)::int AS trades, CASE WHEN bool_and(v.usd IS NOT NULL) THEN sum(v.usd) END AS usd,
      CASE WHEN bool_and(coalesce(v.usd IS NOT NULL AND v.coin_amount > 0, false))
        THEN sum(v.usd) * power(10::numeric, max(c.decimals)) / sum(v.coin_amount) END AS price_usd,
      min(v.occurred_at_ms) AS first_ms, max(v.occurred_at_ms) AS last_ms,
      (array_agg(v.role ORDER BY v.occurred_at_ms DESC, v.notification_id DESC) FILTER (WHERE v.role IS NOT NULL))[1] AS role,
      ${worth()} AS worth, ${worth(" FILTER (WHERE v.fresh)")} AS new,
      (array_agg(v.notification_id ORDER BY v.occurred_at_ms DESC, v.notification_id DESC))[1] AS newest_id
    FROM counted v
    LEFT JOIN blast_coins c ON c.coin_key = v.coin_key
    GROUP BY GROUPING SETS ((v.signal, v.coin_key, v.side), (v.signal, v.coin_key, v.side, v.person, v.actor_account_id))
  )
  SELECT f.from_ms::text AS from_ms, f.from_id::text AS from_id, f.read_through::text AS read_through, f.older,
    g.signal, g.coin_key, g.side, g.whole, g.trades, trim_scale(g.usd)::text AS usd, trim_scale(round(g.price_usd, 18))::text AS price_usd,
    g.first_ms::text AS first_ms, g.last_ms::text AS last_ms, g.role, g.worth, g.new, g.newest_id::text AS newest_id,
    c.coin_type, c.name, c.symbol, c.icon_url, i.callsign, i.display_name, i.avatar_url, i.verified,
    row_number() OVER (ORDER BY g.whole DESC, CASE WHEN g.whole THEN g.last_ms END DESC, g.usd DESC NULLS LAST, g.last_ms DESC, g.newest_id DESC) AS position
  FROM facts f
  JOIN signals g ON TRUE
  LEFT JOIN blast_coins c ON c.coin_key = g.coin_key
  LEFT JOIN social_account_identities i ON i.account_id = g.actor_account_id
  ) page ORDER BY page.position`;

/** The unread rows above one watermark, the newest first: bounded before anything is joined to them. `news` arrived within the week of its event. */
const unreadAbove = (coins: boolean) => `(
      SELECT ${COLUMNS}, n.occurred_at_ms > extract(epoch FROM n.created_at) * 1000 - ${WINDOW_MS} AS news
      FROM social_notifications n
      WHERE n.account_id = $1 AND n.read_at IS NULL AND n.launch_id IS ${coins ? "NOT NULL AND $2::boolean" : "NULL"}
        AND n.notification_id > ${coins ? CURVE_THROUGH : READ_THROUGH}
      ORDER BY n.notification_id DESC LIMIT ${SCAN})`;

/**
 * The bell: the unread signals of the last `SIGNALS_WINDOW_DAYS`, and the ID of
 * the last row that rang. A row rings when it makes its signal worth showing,
 * so not when what arrived in the `SIGNALS_WINDOW_DAYS` before it already did:
 * a person's tenth buy of a coin is no news. That depends on the rows alone,
 * never on when the bell is read, so a row growing old moves nothing. A dev's
 * sale always rings, since only the ones that matter are notified. With nothing
 * unread, which is most polls, both index scans end at once and no more runs.
 *
 * Rows arrive in the order of their IDs, not quite in that of their trades,
 * since two steps write them. So what a row found is everything that `came`
 * before it, less what was `gone` by then: older than its own week. A row
 * already that old when it arrived rings nothing and counts for nothing.
 */
const UNREAD_SQL = `SELECT bell.* FROM (WITH ${signalRows(`
    SELECT n.*, n.occurred_at_ms > $3::bigint - ${WINDOW_MS} AS fresh
    FROM (${unreadAbove(false)} UNION ALL ${unreadAbove(true)}) n`)},
  sized AS (
    SELECT v.*, CASE WHEN v.news THEN (${SHOWS})::int ELSE 0 END AS shows, CASE WHEN v.news THEN coalesce(v.usd, 0) ELSE 0 END AS dollars
    FROM visible v
  ), summed AS (
    SELECT v.*, sum(v.shows) OVER came - coalesce(sum(v.shows) OVER gone, 0) AS week_shows,
      sum(v.dollars) OVER came - coalesce(sum(v.dollars) OVER gone, 0) AS week_dollars
    FROM sized v
    WINDOW came AS (PARTITION BY v.signal ORDER BY v.notification_id),
      gone AS (PARTITION BY v.signal ORDER BY v.occurred_at_ms RANGE BETWEEN UNBOUNDED PRECEDING AND ${WINDOW_MS} PRECEDING)
  )
  SELECT least(count(*), ${NOTIFICATION_UNREAD_CAP})::int AS unread, max(g.rang_id)::text AS newest
  FROM (
    SELECT max(v.notification_id) FILTER (WHERE v.news AND (v.dev_sale
      OR (v.week_shows > 0 OR v.week_dollars >= ${SIGNAL_MIN_USD})
        AND NOT (v.week_shows > v.shows OR v.week_dollars - v.dollars >= ${SIGNAL_MIN_USD}))) AS rang_id
    FROM summed v
    GROUP BY v.signal HAVING ${worth(" FILTER (WHERE v.fresh)")}) g
  ) bell`;

const CURVES_SQL = `
  SELECT curve.pool_id AS launch_id, curve.lifecycle AS curve_lifecycle, curve.quote_reserve::text AS quote_reserve,
    curve.graduation_target::text AS graduation_target, q.symbol AS quote_symbol, q.decimals::int AS quote_decimals
  FROM chain_read_v1.pools curve
  LEFT JOIN chain_read_v1.coin_metadata q ON q.coin_type = curve.quote_type
  WHERE curve.venue = 'blast_curve' AND curve.pool_key = ANY(SELECT 'blast_curve:' || id FROM unnest($1::text[]) AS id)`;

/** A figure the page can hold as a number, else null. */
const safeText = (value: string) => `CASE WHEN ${value} <= ${Number.MAX_SAFE_INTEGER} THEN (${value})::text END`;

const SALES_SQL = `
  SELECT p.presale_id, p.lifecycle, ${safeText("p.start_ms")} AS start_ms, ${safeText("p.end_ms")} AS end_ms,
    ${safeText("floor(p.total_commitments * 10000 / NULLIF(p.raise_target, 0))")} AS filled_bps
  FROM ${SHOWN_PRESALES} p WHERE p.presale_id = ANY($1::text[])`;

for (const statement of [PAGE_SQL, UNREAD_SQL, CURVES_SQL, SALES_SQL]) assertChainReadThroughViews(statement);

type SignalRow = Readonly<{
  from_ms: string; from_id: string; read_through: string; older: boolean;
  signal: string;
  coin_key: string | null; side: "buy" | "sell" | null; whole: boolean; trades: number;
  usd: string | null; price_usd: string | null; first_ms: string; last_ms: string; role: SignalPerson["role"]; worth: boolean; new: boolean; newest_id: string;
  coin_type: string; name: string | null; symbol: string; icon_url: string | null;
  callsign: string | null; display_name: string | null; avatar_url: string | null; verified: boolean | null;
}>;
type CurveRow = Readonly<{
  launch_id: string; curve_lifecycle: string | null; quote_reserve: string | null; graduation_target: string | null;
  quote_symbol: string | null; quote_decimals: number | null;
}>;
type SaleRow = Readonly<{ presale_id: string; lifecycle: string; start_ms: string | null; end_ms: string | null; filled_bps: string | null }>;

const totalsOf = (row: SignalRow) => ({
  trades: row.trades, usd: row.usd, price_usd: row.price_usd, first_ms: Number(row.first_ms), last_ms: Number(row.last_ms), new: row.new,
});

const numberOf = (value: string | null) => (value === null ? null : Number(value));

/** Everybody in each signal, the largest first. A dev or launcher without a public account keeps their share, unnamed. */
function peopleBySignal(rows: readonly SignalRow[]): ReadonlyMap<string, SignalPerson[]> {
  const people = new Map<string, SignalPerson[]>();
  for (const row of rows) {
    if (row.whole || (row.callsign === null && row.role === null)) continue;
    const signal = people.get(row.signal) ?? [];
    people.set(row.signal, signal);
    signal.push({
      account: row.callsign === null ? null
        : { callsign: row.callsign, display_name: row.display_name, avatar_url: row.avatar_url, verified: row.verified === true },
      role: row.role,
      ...totalsOf(row),
    });
  }
  return people;
}

/** One window of `accountId`'s signals, or the next one with a row for `list`. `coins` is false while trading is hidden: then only sales and payouts. */
export async function readSignals(
  db: ReadableDatabase,
  accountId: string,
  before: NotificationCursor | null,
  nowMs: number,
  coins: boolean,
  list: SignalList | null = null,
): Promise<SocialSignals> {
  const { rows } = await db.read<SignalRow>(PAGE_SQL, [accountId, before?.occurredAtMs ?? null, before?.id ?? null, coins, nowMs, list]);
  const window = rows[0];
  const people = peopleBySignal(rows);
  const signals = rows.filter((row) => row.whole && row.worth);
  const listed = (name: SignalList) => signals.filter((row) => row.signal.startsWith(`${name}:`));
  const [bonding, presales, payouts, moves] = [listed("bonding"), listed("presale"), listed("payout"), listed("move")];

  const [notes, curves, sales] = await settledAll([
    readNotificationsById(db, accountId, [...bonding, ...presales, ...payouts, ...moves].map((row) => row.newest_id), nowMs, coins),
    bonding.length ? db.read<CurveRow>(CURVES_SQL, [bonding.map((row) => row.coin_key)]) : { rows: [] },
    presales.length ? db.read<SaleRow>(SALES_SQL, [presales.map((row) => row.coin_key)]) : { rows: [] },
  ]);
  const curveById = new Map(curves.rows.map((row) => [row.launch_id, row]));
  const saleById = new Map(sales.rows.map((row) => [row.presale_id, row]));
  // A row hidden between the two reads has no note, so it drops out.
  const notesOf = (list: readonly SignalRow[]) => list.flatMap((row) => notes.get(row.newest_id) ?? []);

  return {
    from_ms: window ? Number(window.from_ms) : null,
    next_cursor: window?.older ? encodeNotificationCursor({ occurredAtMs: Number(window.from_ms), id: window.from_id }) : null,
    read_through: window?.read_through ?? null,
    trades: signals.flatMap((row): SignalTrade[] => row.side === null ? [] : [{
      side: row.side,
      coin: { coin_key: row.coin_key!, coin_type: row.coin_type, name: row.name || row.symbol, symbol: row.symbol, icon_url: row.icon_url ?? "" },
      ...totalsOf(row),
      people: people.get(row.signal) ?? [],
    }]),
    bonding: bonding.flatMap((row) => {
      const note = notes.get(row.newest_id);
      if (!note) return [];
      const facts = curveById.get(row.coin_key!);
      const curve = facts ? curveOf(facts) : null;
      return [{ note, new: row.new, curve: curve && { ...curve, quote_symbol: facts!.quote_symbol, quote_decimals: facts!.quote_decimals } }];
    }),
    presales: presales.flatMap((row) => {
      const note = notes.get(row.newest_id);
      const sale = saleById.get(row.coin_key!);
      if (!note || !sale) return [];
      return [{
        note,
        new: row.new,
        phase: presalePhase(sale.lifecycle, Number(sale.start_ms ?? 0), Number(sale.end_ms ?? Number.MAX_SAFE_INTEGER), nowMs),
        start_ms: numberOf(sale.start_ms),
        end_ms: numberOf(sale.end_ms),
        filled_bps: numberOf(sale.filled_bps),
        people: people.get(row.signal) ?? [],
      }];
    }),
    payouts: notesOf(payouts),
    moves: notesOf(moves),
  };
}

/** The unread signals of `accountId` (up to `NOTIFICATION_UNREAD_CAP`) and the first unread row of the newest one. */
export async function readUnreadSignals(db: ReadableDatabase, accountId: string, nowMs: number, coins: boolean): Promise<SocialNotificationUnreadNewest> {
  const { rows } = await db.read<{ unread: number; newest: string | null }>(UNREAD_SQL, [accountId, coins, nowMs]);
  return { unread_count: rows[0]?.unread ?? 0, newest_unread_id: rows[0]?.newest ?? null };
}

/** The statements, for EXPLAIN checks. */
export const SIGNAL_STATEMENTS = Object.freeze({ page: PAGE_SQL, unread: UNREAD_SQL });
