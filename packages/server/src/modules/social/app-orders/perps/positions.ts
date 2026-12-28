import {
  APP_PERP_VENUES, type AppPerpPosition, type AppPerpPositions, type AppPerpVenue,
} from "@blast/core/modules/social/contracts/app-perps.ts";

import { createReadCache } from "../../read-cache.ts";
import { usdText } from "../amounts.ts";
import type { PerpAccountRow } from "../store.ts";
import type { PerpAccount } from "./actions.ts";

/** The person's screen asks this often. Everybody who asks for one wallet in the same moment shares a read. */
const NEXT_READ_MS = 5_000;
const SHARED_MS = 1_000;
const WALLETS = 5_000;

/** One account at a venue with its money, in USDC atoms. */
export type HeldAccount = Readonly<{ account: PerpAccount; free: bigint; /** Margin in positions. */ held: bigint; /** Won, and still to be paid. */ waiting: bigint; /** What it would all be in the wallet now. */ worth: bigint }>;
export type VenueHoldings = Readonly<{ accounts: readonly HeldAccount[]; positions: readonly AppPerpPosition[] }>;
/** An error is never "nothing there". */
export type ReadHoldings = (owner: string, signal: AbortSignal) => Promise<VenueHoldings>;

type AccountView = AppPerpPositions["accounts"][number];
const NO_ACCOUNT = { free_usd: null, held_usd: null, waiting_payout_usd: null, account_id: null, key_id: null, account_number: null, created: null } as const;

export type PerpPositionsDependencies = Readonly<{
  venues: Readonly<Record<AppPerpVenue, ReadHoldings>>;
  /** The accounts that the person's own orders made, with the bytes and the signature that made each. */
  madeBy: (accountId: string) => Promise<readonly PerpAccountRow[]>;
  /** Where the person has traded, also when no account was kept: then the venue still has to be asked. */
  usedBy: (accountId: string) => Promise<readonly AppPerpVenue[]>;
  now?: () => number;
}>;

/** What a person has at both venues, read from the venues each time. */
export function createPerpPositions({ venues, madeBy, usedBy, now = Date.now }: PerpPositionsDependencies) {
  const people = createReadCache<Readonly<Record<AppPerpVenue, VenueHoldings | null>>>(SHARED_MS, WALLETS, now);
  const holdings = (address: string) => people.read(address, async () => {
    const signal = AbortSignal.timeout(8_000);
    const [aftermath, parchment] = await Promise.all(APP_PERP_VENUES.map((venue) => venues[venue](address, signal).catch(() => null)));
    return { aftermath: aftermath!, parchment: parchment! };
  });

  return Object.freeze({
    async read(accountId: string, address: string): Promise<AppPerpPositions> {
      const [found, made] = await Promise.all([holdings(address), madeBy(accountId)]);
      const accountView = (venue: AppPerpVenue, { account, free, held, waiting }: HeldAccount): AccountView => {
        const proof = made.find((row) => row.venue === venue && row.accountId === account.accountId);
        return {
          venue, status: "ready", free_usd: usdText(free), held_usd: usdText(held), waiting_payout_usd: usdText(waiting), account_id: account.accountId, key_id: account.keyId, account_number: account.number,
          created: proof ? { transaction_id: proof.transactionId, bytes: proof.bytes.toString("base64"), signature: proof.signature.toString("base64") } : null,
        };
      };
      const unavailable = APP_PERP_VENUES.filter((venue) => found[venue] === null);
      return {
        complete: unavailable.length === 0, unavailable,
        accounts: APP_PERP_VENUES.flatMap((venue): AccountView[] => {
          const accounts = found[venue]?.accounts;
          if (!accounts?.length) return [{ venue, status: accounts ? "missing" : "unavailable", ...NO_ACCOUNT }];
          return accounts.map((account) => accountView(venue, account));
        }),
        positions: APP_PERP_VENUES.flatMap((venue) => found[venue]?.positions ?? []),
        next_read_ms: NEXT_READ_MS,
      };
    },
    /** What the balance shows beside the free dollars, in USDC atoms. Null when a venue where the person has an account doesn't answer. */
    async worth(accountId: string, address: string): Promise<bigint | null> {
      const used = await usedBy(accountId);
      if (used.length === 0) return 0n;
      const found = await holdings(address);
      if (used.some((venue) => found[venue] === null)) return null;
      return APP_PERP_VENUES.reduce((sum, venue) => (found[venue]?.accounts ?? []).reduce((total, { worth }) => total + worth, sum), 0n);
    },
  });
}
export type PerpPositions = ReturnType<typeof createPerpPositions>;
