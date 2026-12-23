import { createHash } from "node:crypto";
import { pnlHistory, type PnlHistory } from "@blast/server/modules/social/portfolio/pnl.ts";
import type { WalletHoldings } from "@blast/server/modules/social/portfolio/wallet-holdings.ts";

/**
 * A kept history is read again after this long even when nothing seems new: a row the indexer corrects or writes late
 * changes no balance and shows in no recent activity, so this is the longest such a row stays out of a figure.
 */
export const TRADER_HISTORY_MAX_AGE_MS = 60 * 60_000;
/** A history that came out incomplete is read again after this long, then after twice as long each time, up to the maximum age. */
export const TRADER_HISTORY_RETRY_MS = 2 * 60_000;
/** Accounts and their coins over all kept histories. Ours: far above today's few thousand, it only bounds the memory. */
export const TRADER_HISTORY_MAX_SIZE = 100_000;

/** The figures of wallets nobody read yet: unknown. */
const UNREAD: PnlHistory = pnlHistory({ rows: [], truncated: true, unread: true });

type Kept = Readonly<{
  history: PnlHistory;
  /** The digest of the wallets it covers. */
  wallets: string;
  /** What those wallets held then: null while they were not synced, `ANY_BALANCE` after a read that failed. */
  balances: string | null;
  nextReadMs: number;
  /** Reads in a row that found nothing new and were still incomplete. */
  failures: number;
}>;
const ANY_BALANCE = "any";

/**
 * The Blast coins held and how many of each. A transfer or a reward changes it, unless another one of the same size
 * undoes it before the next look: such a pair waits for the hourly read, as a late row does.
 */
function balancesDigest(wallet: WalletHoldings): string {
  const held = wallet.holdings.flatMap(({ launch_id, presale_id, coin_type, balance }) =>
    (launch_id !== undefined || presale_id !== null) && balance !== "0" ? [`${coin_type}:${balance}`] : []);
  return createHash("md5").update(held.sort().join(",")).digest("hex");
}

/** The account's own minute of the hour, so that the hourly reads never come together, also after a restart. */
function nextTurn(account: string, nowMs: number): number {
  const turn = createHash("md5").update(account).digest().readUInt32BE(0) % TRADER_HISTORY_MAX_AGE_MS;
  const wait = (turn - (nowMs % TRADER_HISTORY_MAX_AGE_MS) + TRADER_HISTORY_MAX_AGE_MS) % TRADER_HISTORY_MAX_AGE_MS;
  return nowMs + (wait || TRADER_HISTORY_MAX_AGE_MS);
}

/** One read's result: `complete` when every launch of the account is accounted for, `recent` when it just traded. */
export type ReadHistory = Readonly<{ history: PnlHistory; wallets: string; holdings: WalletHoldings; complete: boolean; recent: boolean }>;

export type TraderHistories = ReturnType<typeof createTraderHistories>;

/**
 * Every ranked account's history, in the memory of the process that refreshes the leaderboard (`trader-pnl.ts`). A
 * price changes a figure but no history, so a new price needs none of the account's rows. The history is read again
 * when an account traded, linked a wallet or holds other balances than it did, and at the latest after an hour.
 */
export function createTraderHistories(maxSize = TRADER_HISTORY_MAX_SIZE) {
  const kept = new Map<string, Kept>();
  let coins = 0;

  function drop(account: string): void {
    const entry = kept.get(account);
    if (!entry) return;
    coins -= entry.history.book.coins.size;
    kept.delete(account);
  }

  function put(account: string, entry: Kept): void {
    drop(account);
    kept.set(account, entry);
    coins += entry.history.book.coins.size;
    // The one read longest ago goes first.
    for (const oldest of kept.keys()) {
      if (kept.size + coins <= maxSize) return;
      drop(oldest);
    }
  }

  /** Something is new: the history is due until it is read, however long that takes. */
  function expire(account: string): void {
    const entry = kept.get(account);
    if (entry) kept.set(account, { ...entry, nextReadMs: 0 });
  }

  function retryAt(nowMs: number, failures: number): number {
    return nowMs + Math.min(TRADER_HISTORY_MAX_AGE_MS, TRADER_HISTORY_RETRY_MS * 2 ** failures);
  }

  return {
    /** Whether the account's history was read, or tried, for these wallets. */
    covers(account: string, wallets: string): boolean {
      return kept.get(account)?.wallets === wallets;
    },
    /** When the account's history is to be read again: 0 when it never was for these wallets, or has news. */
    nextRead(account: string, wallets: string): number {
      const entry = kept.get(account);
      return entry?.wallets === wallets ? entry.nextReadMs : 0;
    },
    /** The kept history. Unknown while a wallet is not synced, and once the wallets hold something else: then it is due. */
    find(account: string, wallets: string, holdings: WalletHoldings): PnlHistory {
      const entry = kept.get(account);
      if (entry?.wallets !== wallets || holdings.sync.status !== "ready") return UNREAD;
      if (entry.balances === ANY_BALANCE || entry.balances === balancesDigest(holdings)) return entry.history;
      expire(account);
      return UNREAD;
    },
    expire,
    keep(account: string, { history, wallets, holdings, complete, recent }: ReadHistory, nowMs: number): void {
      const before = kept.get(account);
      if (history.unread) {
        // Nothing was read. What was known stays and is tried again; else the wallets' first sync asks for the read.
        if (before?.wallets === wallets && before.balances !== null) {
          const failures = recent ? 0 : before.failures + 1;
          put(account, { ...before, failures, nextReadMs: retryAt(nowMs, failures) });
        } else put(account, { history: UNREAD, wallets, balances: null, nextReadMs: nextTurn(account, nowMs), failures: 0 });
        return;
      }
      const balances = balancesDigest(holdings);
      const nothingNew = !recent && before?.wallets === wallets && before.balances === balances;
      const failures = !complete && nothingNew ? before.failures + 1 : 0;
      put(account, { history, wallets, balances, failures, nextReadMs: complete ? nextTurn(account, nowMs) : retryAt(nowMs, failures) });
    },
    /** A read that failed says nothing: the account waits before it costs another one. */
    fail(account: string, wallets: string, nowMs: number): void {
      const failures = (kept.get(account)?.failures ?? -1) + 1;
      put(account, { history: UNREAD, wallets, balances: ANY_BALANCE, failures, nextReadMs: retryAt(nowMs, failures) });
    },
    /** Forget the accounts that left the board. */
    prune(listed: Readonly<{ has(account: string): boolean }>): void {
      for (const account of kept.keys()) if (!listed.has(account)) drop(account);
    },
    size: () => ({ accounts: kept.size, coins }),
  };
}
