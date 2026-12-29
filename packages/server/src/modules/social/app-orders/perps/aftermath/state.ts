import { createReadCache } from "../../../read-cache.ts";
import { isListedFee, type ListedFee } from "../actions.ts";
import type { AftermathApi, Book, MarketEntry } from "./api.ts";
import { accountInUse, LISTED_MARKETS, type AccountOnChain, type AftermathChain, type MarketOnChain, type PositionOnChain, type TicketOnChain } from "@blast/core/modules/perps/aftermath/chain.ts";
import { waitingOrderId, type OrderOnChain } from "./lists.ts";
import { BILLIONTH, holdingOf, levelsOf } from "@blast/core/modules/perps/aftermath/numbers.ts";
import type { OrdersOfMarket } from "./order-details.ts";
import type { Now } from "./plans.ts";
import type { PartnerFee } from "@blast/core/modules/perps/aftermath/contract.ts";
import type { StopTicket } from "@blast/core/modules/perps/aftermath/stops.ts";

/** Everybody shares one read of the markets and one of each book. Aftermath's price is good for 15 seconds. */
const MARKETS_MS = 1_000;
const BOOK_MS = 1_000;

/** A stop of this market that the app made. Only we know its values: the chain keeps their hash. */
export type OwnStop = Readonly<{
  ticket: TicketOnChain; stop: StopTicket;
  /** It carries a fee that the account no longer allows, so the contract would refuse to run it. */
  feeRefused: boolean;
}>;
/** Blast's fee for this account, and whether its owner allows it already. Null takes none. */
export type BlastFee = Readonly<{ partner: PartnerFee; approved: boolean }> | null;
export type MarketOfPerson = Readonly<{
  market: MarketOnChain;
  /** Null when Aftermath's service doesn't answer: no order opens then, but every position can still be closed. */
  book: Book | null;
  account: AccountOnChain | null;
  /** Null when the account never used this market. */
  position: PositionOnChain | null;
  /** Every order that waits, as many as Sui counts, with what the book on Sui says about each. */
  waiting: Readonly<{
    pending: MarketEntry["pendingOrders"]; onChain: ReadonlyMap<string, OrderOnChain>;
    /** Orders that Sui counts and nobody could name, because Aftermath's service doesn't answer. Only a way out goes on then. */
    unlisted: number;
  }>;
  stops: readonly OwnStop[];
  fee: BlastFee;
  nowMs: number;
}>;
/** Aftermath's list of waiting orders and Sui don't agree yet: an order was just placed, filled or cancelled. */
export type Changing = "changing";

const NONE_WAIT: MarketOfPerson["waiting"] = { pending: [], onChain: new Map(), unlisted: 0 };
/** `leaves` is for a way out: it goes on when nobody can name the orders that wait. */
type Asked = Readonly<{ signal: AbortSignal; leaves: boolean }>;

export type AftermathStateDependencies = Readonly<{
  chain: Omit<AftermathChain, "standing" | "accountRefs">;
  api: Pick<AftermathApi, "book" | "markets">;
  orderDetails: (markets: readonly OrdersOfMarket[], signal: AbortSignal) => Promise<ReadonlyMap<string, OrderOnChain>>;
  /** The values behind these hashes, for the ones that the app made. */
  stopsOf: (hashes: readonly string[]) => Promise<ReadonlyMap<string, StopTicket>>;
  /** Blast's fee as it is set now. Without it Blast takes none. */
  partner?: () => PartnerFee | null;
  now?: () => number;
}>;

export function createAftermathState({ chain, api, orderDetails, stopsOf, partner = () => null, now = Date.now }: AftermathStateDependencies) {
  const markets = createReadCache<readonly MarketOnChain[]>(MARKETS_MS, 1, now);
  const books = createReadCache<Book>(BOOK_MS, LISTED_MARKETS.length, now);
  const readBook = (marketId: string) => books.read(marketId, () => api.book(marketId)).catch(() => null);
  const readMarkets = () => markets.read("all", () => chain.markets());

  async function waitingOf(market: MarketOnChain, account: AccountOnChain, position: PositionOnChain | null, { signal, leaves }: Asked): Promise<MarketOfPerson["waiting"] | Changing> {
    if (!position || position.orders === 0) return NONE_WAIT;
    const listed = await api.markets(account.number).catch((error: unknown) => {
      if (!leaves) throw error;
      return null;
    });
    if (!listed) return { ...NONE_WAIT, unlisted: position.orders };
    const pending = listed.find(({ marketId }) => marketId === market.marketId)?.pendingOrders ?? [];
    if (new Set(pending.map(({ orderId }) => orderId)).size !== position.orders) return "changing";
    const onChain = await orderDetails([{ marketId: market.marketId, clearingHouse: market.refs.clearingHouse, numbers: pending.map(({ orderId }) => orderId) }], signal);
    return pending.every(({ orderId }) => onChain.has(waitingOrderId(market.marketId, orderId))) ? { pending, onChain, unlisted: 0 } : "changing";
  }

  /** The account's stops that the app made, in every market. One from somewhere else hides its market, so it is left out. */
  async function stops(accountId: string, signal: AbortSignal): Promise<readonly OwnStop[]> {
    const tickets = await chain.tickets(accountId, signal);
    const known = tickets.length > 0 ? await stopsOf(tickets.map(({ hash }) => hash)) : new Map<string, StopTicket>();
    const partners = [...new Set([...known.values()].flatMap(({ fee }) => fee?.integratorId ?? []))];
    const limits = new Map(await Promise.all(partners.map(async (each) => [each, await chain.feeLimit(accountId, each, signal)] as const)));
    return tickets.flatMap((ticket) => {
      const stop = known.get(ticket.hash);
      return stop ? [{ ticket, stop, feeRefused: stop.fee !== null && (limits.get(stop.fee.integratorId) ?? 0) < stop.fee.fee }] : [];
    });
  }

  /** What an account allowed earlier counts when that is less than today's fee: only its owner can allow more. */
  async function feeOf(account: AccountOnChain | null, signal: AbortSignal): Promise<BlastFee> {
    const fee = partner();
    if (!fee) return null;
    const limit = account && await chain.feeLimit(account.accountId, fee.integratorId, signal);
    if (limit === null) return { partner: fee, approved: false };
    // An account that allows nothing pays nothing, and isn't asked again.
    return limit === 0 ? null : { partner: { ...fee, fee: Math.min(fee.fee, limit) }, approved: true };
  }

  return Object.freeze({
    markets: readMarkets, stops,
    /** Every account of one person with what it holds in the app's markets. */
    async overview(owner: string, signal: AbortSignal) {
      const [all, accounts] = await Promise.all([readMarkets(), chain.accounts(owner, signal)]);
      return Promise.all(accounts.map(async (account) => {
        const [found, own, fee] = await Promise.all([chain.positions(account.number, LISTED_MARKETS, signal), stops(account.accountId, signal), feeOf(account, signal)]);
        const held = all.flatMap((market) => {
          const position = found.get(market.marketId);
          return position && (position.base !== 0n || position.margin > 0n) ? [{ market, position, fee, stops: own.filter(({ stop }) => stop.market === market.marketId) }] : [];
        });
        return { account, held: await Promise.all(held.map(async (each) => ({ ...each, book: each.position.base === 0n ? null : await readBook(each.market.marketId) }))), nowMs: now() };
      }));
    },
    accounts: chain.accounts, positions: chain.positions, settlement: chain.settlement,
    /** How many orders wait in one market, as Sui counts them now. */
    waitingCount: async (number: bigint, marketId: string, signal: AbortSignal): Promise<number> => (await chain.positions(number, [marketId], signal)).get(marketId)?.orders ?? 0,
    /**
     * One market for one person: with the account that `number` names, or the one that new positions go to. Null for a
     * market or an account that isn't theirs or ours.
     */
    async read(owner: string, marketId: string, number: bigint | null, signal: AbortSignal, leaves = false): Promise<MarketOfPerson | Changing | null> {
      const [all, book, accounts] = await Promise.all([readMarkets(), readBook(marketId), chain.accounts(owner, signal)]);
      const market = all.find((each) => each.marketId === marketId);
      const account = number === null ? accountInUse(accounts) : accounts.find((each) => each.number === number) ?? null;
      if (!market || (number !== null && !account)) return null;
      if (!account) return { market, book, account, position: null, waiting: NONE_WAIT, stops: [], fee: await feeOf(null, signal), nowMs: now() };
      const [positions, own, fee] = await Promise.all([chain.positions(account.number, [marketId], signal), stops(account.accountId, signal), feeOf(account, signal)]);
      const position = positions.get(marketId) ?? null;
      const waiting = await waitingOf(market, account, position, { signal, leaves });
      return waiting === "changing" ? waiting : { market, book, account, position, waiting, stops: own.filter(({ stop }) => stop.market === marketId), fee, nowMs: now() };
    },
  });
}
export type AftermathState = ReturnType<typeof createAftermathState>;

/** The fee for one caller: none when their app's list doesn't have it, because their phone would refuse the trade. */
export const feeInList = (fee: BlastFee, listed: ListedFee): BlastFee => (fee && isListedFee(listed, fee.partner.integratorId, fee.partner.fee) ? fee : null);

/** What a trade pays Blast. One that opens can ask for the approval too. A way out can't, so without one it pays nothing. */
export const chargedFee = (fee: BlastFee, opens: boolean): PartnerFee | null => (fee && (opens || fee.approved) ? fee.partner : null);

/** The same moment as the plans take it, with the fee that a trade pays then. */
export const nowOf = ({ market, book, position, nowMs }: Pick<MarketOfPerson, "market" | "book" | "position" | "nowMs">, fee: PartnerFee | null): Now => ({
  market, holding: position ? holdingOf(market, position, nowMs) : null, blastFee: BigInt(fee?.fee ?? 0) * BILLIONTH, nowMs, book: book && { bids: levelsOf(book.bids), asks: levelsOf(book.asks) },
});
