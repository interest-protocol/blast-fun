import { throughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { KNOWN_BUYS_PER_COIN, KNOWN_BUYS_SPAN_MS, type KnownBuy, type KnownBuys } from "@blast/core/modules/social/contracts/known-buys.ts";
import { toUsd } from "@blast/core/modules/social/items/decimal.ts";
import { addressesOfAccountsSql } from "@blast/core/modules/social/presales/sql.ts";
import { namedWalletsOfSql } from "@blast/core/modules/social/read-model/naming.ts";
import { tinyTradeSql } from "@blast/core/modules/social/read-model/trade-size.ts";
import { TINY_TRADE_USD } from "@blast/core/modules/social/contracts/coin-market.ts";
import { UNSOLD_LEFTOVER } from "@blast/core/modules/social/read-model/trade-leftover.ts";
import { readThesisCoins } from "../coin-theses/coins.ts";
import { actorOf } from "../home/aggregate.ts";
import { readPeople } from "../home/coins.ts";
import type { HoldersReadContext } from "../home/holders.ts";
import { readProWallets } from "../home/pro-traders.ts";
import { optionalSource } from "../optional-source.ts";
import type { PadReader } from "../pads/read.ts";
import { readHomeBounds, ROW_ORDER, type HomeBounds } from "../home/sql.ts";

/** Wallets the naming rule names, and the time from which it does. */
export type NamedWallets = ReadonlyMap<string, Readonly<{ accountId: string; fromMs: number }>>;
/** Those of followed accounts, and whether each shares what it holds and makes. */
export type FollowedWallets = ReadonlyMap<string, Readonly<{ accountId: string; fromMs: number; shares: boolean }>>;

/** Not those either of whom blocked the other: a block ends the blocker's follow, and the blocked person is not told and keeps theirs. */
const FOLLOWED_SQL = `SELECT f.target_id::uuid FROM social_follows f WHERE f.follower_account_id = $1::uuid AND f.target_kind = 'account'
    AND NOT EXISTS (SELECT 1 FROM social_account_blocks b WHERE (b.blocker_account_id = f.target_id::uuid AND b.blocked_account_id = $1::uuid)
      OR (b.blocker_account_id = $1::uuid AND b.blocked_account_id = f.target_id::uuid))`;

/** The accounts the viewer follows. On the primary: a block ends it at once, and only there it can be read. */
export async function readFollowedAccounts(primary: ReadableDatabase, viewerAccountId: string): Promise<readonly string[]> {
  return (await primary.read<{ account_id: string }>(`SELECT account_id FROM (${FOLLOWED_SQL}) f(account_id)`, [viewerAccountId])).rows.map((row) => String(row.account_id));
}

/** Those of `accountIds` who blocked the viewer or whom the viewer blocked, now. On the primary, where a block just made counts. */
export async function readBlocksWith(primary: ReadableDatabase, viewerAccountId: string, accountIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (accountIds.length === 0) return new Set();
  const { rows } = await primary.read<{ account_id: string }>(`SELECT x.account_id::text AS account_id FROM unnest($2::uuid[]) x(account_id)
    WHERE EXISTS (SELECT 1 FROM social_account_blocks b WHERE (b.blocker_account_id = x.account_id AND b.blocked_account_id = $1::uuid)
      OR (b.blocker_account_id = $1::uuid AND b.blocked_account_id = x.account_id))`, [viewerAccountId, accountIds]);
  return new Set(rows.map((row) => row.account_id));
}

/** $1 viewer: the wallets of the accounts the viewer follows, found by address so the owners view ranks those alone. */
const FOLLOWED_WALLETS_SQL = `SELECT n.*, s.portfolio_public AS shares FROM (${namedWalletsOfSql(`ARRAY(SELECT w.address FROM (${addressesOfAccountsSql(`ARRAY(${FOLLOWED_SQL})`)}) w)`)}) n
  JOIN social_accounts s ON s.account_id = n.account_id WHERE n.account_id IN (${FOLLOWED_SQL})`;

/** The same, without the accounts that keep their portfolio to themselves: what a wallet holds or made is said under a name only with it shared. */
const FOLLOWED_HOLDERS_SQL = `${FOLLOWED_WALLETS_SQL} AND s.portfolio_public`;

export async function readFollowedWallets(primary: ReadableDatabase, viewerAccountId: string, of: "trades" | "holdings" = "trades"): Promise<FollowedWallets> {
  const text = of === "trades" ? FOLLOWED_WALLETS_SQL : FOLLOWED_HOLDERS_SQL;
  const { rows } = await primary.read<{ address: string; account_id: string; named_from_ms: string; shares: boolean }>(text, [viewerAccountId]);
  return new Map(rows.map((row) => [row.address, { accountId: String(row.account_id), fromMs: Math.ceil(Number(row.named_from_ms)), shares: row.shares === true }]));
}

/** The wallets of $1, at most $2. */
const OWN_WALLETS_SQL = `SELECT own.address FROM (${addressesOfAccountsSql("ARRAY[$1::uuid]")}) own LIMIT $2::int`;

export async function readOwnWallets(primary: ReadableDatabase, accountId: string, atMost: number): Promise<readonly string[]> {
  return (await primary.read<{ address: string }>(OWN_WALLETS_SQL, [accountId, atMost])).rows.map(({ address }) => address);
}

/**
 * $1 coin types, $2 wallets, $3 when each is named from, $4 from (exclusive), $5 to, $6 the market checkpoint: each
 * coin's newest buys by those wallets. One range of `activity (actor, coin_type, timestamp_ms …)` per wallet and coin,
 * so a busy coin costs no more than a quiet one.
 */
const BUYS_SQL = throughViews(`SELECT a.* FROM unnest($1::text[]) asked(coin_type)
  CROSS JOIN LATERAL (
    SELECT 'a:' || b.activity_id AS entry_id, b.coin_type, b.actor, b.timestamp_ms::text AS at_ms, b.coin_amount::text AS coin_atoms,
      b.usd_value::text AS usd, b.market_cap_usd::text AS market_cap_usd
    FROM unnest($2::text[], $3::bigint[]) known(address, named_from_ms)
    CROSS JOIN LATERAL (
      SELECT a.activity_id, a.coin_type, a.actor, a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part, a.coin_amount, a.usd_value, a.market_cap_usd
      FROM chain_read_v1.activity a
      WHERE a.actor = known.address AND a.coin_type = asked.coin_type
        AND a.timestamp_ms > $4::bigint AND a.timestamp_ms >= known.named_from_ms AND a.timestamp_ms <= $5::bigint
        AND a.kind = 'trade_buy' AND a.checkpoint <= $6::bigint AND NOT ${tinyTradeSql("a")} AND NOT ${UNSOLD_LEFTOVER}
      ORDER BY ${ROW_ORDER("a")} LIMIT ${KNOWN_BUYS_PER_COIN}
    ) b
    ORDER BY ${ROW_ORDER("b")} LIMIT ${KNOWN_BUYS_PER_COIN}
  ) a`);

/** `entry_id` ends in the trade's place on the chain: checkpoint, tx slot, event slot and part. */
type BuyRow = Readonly<{ entry_id: string; coin_type: string; actor: string; at_ms: string; coin_atoms: string | null; usd: string | null; market_cap_usd: string | null }>;
type FoundBuy = Readonly<{ coinType: string; buy: KnownBuy }>;
/** Buys by wallet, not yet said whose they are. */
type WalletBuys = Readonly<{ wallets: NamedWallets; rows: readonly BuyRow[] }>;
const NO_BUYS: WalletBuys = { wallets: new Map(), rows: [] };

/** $1 addresses: the ones a pro trader's profile still shows. The held wallets can be a minute old and the held buys ten seconds. */
const SHOWN_WALLETS_SQL = `SELECT n.address, n.account_id::text AS account_id, n.named_from_ms::text AS named_from_ms
  FROM (${namedWalletsOfSql("$1::text[]")}) n JOIN social_accounts a ON a.account_id = n.account_id WHERE a.portfolio_public`;

async function stillShown(db: ReadableDatabase, rows: readonly BuyRow[], wallets: NamedWallets): Promise<readonly BuyRow[]> {
  if (rows.length === 0) return rows;
  const shown = await db.read<{ address: string; account_id: string; named_from_ms: string }>(SHOWN_WALLETS_SQL, [[...new Set(rows.map((row) => row.actor))]]);
  const now = new Map(shown.rows.map((row) => [row.address, row]));
  return rows.filter((row) => {
    const wallet = now.get(row.actor);
    return wallet?.account_id === wallets.get(row.actor)!.accountId && Number(row.at_ms) >= Number(wallet.named_from_ms);
  });
}

async function readListedBuys(db: ReadableDatabase, coinTypes: readonly string[], wallets: NamedWallets, bounds: HomeBounds): Promise<readonly BuyRow[]> {
  if (coinTypes.length === 0) return [];
  const { rows } = await db.read<BuyRow>(BUYS_SQL, [
    coinTypes, [...wallets.keys()], [...wallets.values()].map((wallet) => wallet.fromMs),
    bounds.clockMs - KNOWN_BUYS_SPAN_MS, bounds.clockMs, bounds.marketCheckpoint,
  ]);
  return rows;
}

/** Pad buys read for each coin: more than are shown, as dust and buys from before a wallet was named drop out here. */
const PAD_BUYS_READ = 3 * KNOWN_BUYS_PER_COIN;

/** The same buys of other launchpads' coins. None when they can't be read: Blast's coins still answer. */
async function readPadBuys(pads: PadReader, coins: readonly SharedCoin[], wallets: NamedWallets, bounds: HomeBounds): Promise<readonly BuyRow[]> {
  const typeOf = new Map(coins.flatMap((coin) => coin.launchId === null ? [] : [[coin.launchId, coin.coin_type] as const]));
  if (typeOf.size === 0) return [];
  const trades = await optionalSource("pad_known_buys", () => pads.buys([...typeOf.keys()], [...wallets.keys()], PAD_BUYS_READ), []);
  return trades.flatMap((trade) => {
    const wallet = trade.trader === null ? undefined : wallets.get(trade.trader);
    const coinType = typeOf.get(trade.launch_id);
    const shown = wallet && coinType && trade.side === "buy" && trade.timestamp_ms >= wallet.fromMs
      && trade.timestamp_ms > bounds.clockMs - KNOWN_BUYS_SPAN_MS
      && (trade.amount_usd === null || Number(trade.amount_usd) >= Number(TINY_TRADE_USD));
    return shown ? [{
      entry_id: `p:${trade.cursor.replaceAll("-", ":")}`,
      coin_type: coinType,
      actor: trade.trader!,
      at_ms: String(trade.timestamp_ms),
      coin_atoms: trade.coin_amount,
      usd: trade.amount_usd,
      market_cap_usd: trade.market_cap_usd,
    }] : [];
  });
}

async function readBuys(db: ReadableDatabase, coins: readonly SharedCoin[], wallets: NamedWallets, bounds: HomeBounds, pads: PadReader): Promise<WalletBuys> {
  if (wallets.size === 0) return { wallets, rows: [] };
  const listed = coins.filter((coin) => coin.launchId === null).map((coin) => coin.coin_type);
  const rows = (await Promise.all([
    readListedBuys(db, listed, wallets, bounds),
    readPadBuys(pads, coins, wallets, bounds),
  ])).flat();
  return { wallets, rows };
}

/** The buys with who made them, as their privacy is now: for one answer, never held for another. */
async function nameBuys(db: ReadableDatabase, { wallets, rows: found }: WalletBuys, relation: KnownBuy["relation"]): Promise<readonly FoundBuy[]> {
  const rows = relation === "trader" ? await stillShown(db, found, wallets) : found;
  const accountOf = (row: BuyRow) => wallets.get(row.actor)!.accountId;
  const people = await readPeople(db, rows.map(accountOf));
  return rows.flatMap((row) => {
    const actor = actorOf({ account_id: accountOf(row), wallet: row.actor }, people.identities);
    if (actor.type !== "account") return [];
    return [{ coinType: row.coin_type, buy: {
      entry_id: row.entry_id,
      at_ms: Number(row.at_ms),
      actor,
      relation,
      coin_atoms: row.coin_atoms,
      usd: row.usd === null ? null : toUsd(row.usd),
      market_cap_usd: row.market_cap_usd === null ? null : toUsd(row.market_cap_usd),
    } }];
  });
}

/** Which of these accounts the reader has a block with. */
type BlocksWith = (accountIds: readonly string[]) => Promise<ReadonlySet<string>>;

export type KnownBuysContext = Readonly<{ nowMs: number; tradesHidden: boolean; pads: PadReader }> & Pick<HoldersReadContext, "trackedPoolMarket">;

/** A coin asked for, its cap now, and its launch when it is another launchpad's. */
type SharedCoin = Readonly<{ coin_type: string; market_cap_usd: string | null; launchId: string | null }>;

/**
 * What every reader of these coins shares: their market caps now, and the known traders' buys, null when those can't
 * be read. Held for some seconds, so it names nobody: each answer looks up who is still shown.
 */
export type SharedKnownBuys = Readonly<{
  bounds: HomeBounds;
  coins: readonly SharedCoin[];
  traders: WalletBuys | null;
}>;

export async function readSharedKnownBuys(db: ReadableDatabase, coinTypes: readonly string[], context: KnownBuysContext): Promise<SharedKnownBuys> {
  const [bounds, listed] = await Promise.all([readHomeBounds(db, context.nowMs), readThesisCoins(db, coinTypes, context)]);
  const coins = (await Promise.all(coinTypes.map(async (coinType): Promise<readonly SharedCoin[]> => {
    const coin = listed.get(coinType);
    if (coin) return [{ coin_type: coinType, market_cap_usd: coin.market_cap_usd, launchId: null }];
    const pad = await optionalSource("pad_coin", () => context.pads.coin(coinType), null);
    return pad ? [{ coin_type: coinType, market_cap_usd: pad.market_cap_usd === null ? null : toUsd(pad.market_cap_usd), launchId: pad.launch_id }] : [];
  }))).flat();
  const traders = context.tradesHidden ? NO_BUYS : await optionalSource("known_trader_buys", async () => {
    const wallets = await readProWallets(db, context.nowMs);
    return wallets && readBuys(db, coins, wallets, bounds, context.pads);
  }, null);
  return { bounds, coins, traders };
}

/** `ROW_ORDER`, as an entry id spells it after its first letter: `<checkpoint>:<tx slot>:<event slot>:<part>`, a pad's trade without the part. */
function newestFirst(a: FoundBuy, b: FoundBuy): number {
  const later = b.buy.entry_id.split(":").slice(1).map(Number);
  const steps = a.buy.entry_id.split(":").slice(1).map((slot, index) => later[index]! - Number(slot));
  return b.buy.at_ms - a.buy.at_ms || (steps.find((step) => step !== 0) ?? 0);
}

/** Known traders' buys under their names, without those of anybody the reader has a block with. */
async function nameTraderBuys(db: ReadableDatabase, { wallets, rows }: WalletBuys, blocksWith: BlocksWith): Promise<readonly FoundBuy[]> {
  const accountOf = (row: BuyRow) => wallets.get(row.actor)!.accountId;
  const blocked = await blocksWith([...new Set(rows.map(accountOf))]);
  return nameBuys(db, { wallets, rows: rows.filter((row) => !blocked.has(accountOf(row))) }, "trader");
}

/**
 * The shared answer with the reader's followed people's buys: a buy in both lists is the followed person's. The shared
 * half knows no reader, so `blocksWith` says for each answer whom the reader has a block with; without that, no trader is named.
 */
export async function withFollowedBuys(
  db: ReadableDatabase,
  shared: SharedKnownBuys,
  followed: NamedWallets,
  blocksWith: BlocksWith,
  context: KnownBuysContext,
): Promise<KnownBuys> {
  const { bounds, coins, traders } = shared;
  const [known, own] = await Promise.all([
    traders && optionalSource("known_trader_names", () => nameTraderBuys(db, traders, blocksWith), null),
    context.tradesHidden ? [] : readBuys(db, coins, followed, bounds, context.pads).then((buys) => nameBuys(db, buys, "followed")),
  ]);
  const byEntry = new Map([...known ?? [], ...own].map((found) => [found.buy.entry_id, found]));
  const newest = [...byEntry.values()].sort(newestFirst);
  return {
    from_ms: Math.max(0, bounds.clockMs - KNOWN_BUYS_SPAN_MS),
    traders_ready: known !== null,
    coins: coins.map((coin) => ({
      coin_type: coin.coin_type,
      market_cap_usd: coin.market_cap_usd,
      buys: newest.filter((found) => found.coinType === coin.coin_type).slice(0, KNOWN_BUYS_PER_COIN).map((found) => found.buy),
    })),
  };
}
