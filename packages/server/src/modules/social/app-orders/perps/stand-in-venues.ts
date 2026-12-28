import { randomBytes } from "node:crypto";

import { APP_PERP_VENUES, type AppPerpVenue } from "@blast/core/modules/social/contracts/app-perps.ts";

import { usdAtoms } from "../amounts.ts";
import { DOLLAR_ASSETS, type BuildResult, type PerpsPort } from "../chains.ts";
import type { PerpAccount, PerpAction, PerpEnd, PerpPlan, PerpPriced } from "./actions.ts";
import type { PerpVenues } from "./port.ts";
import type { ReadHoldings } from "./positions.ts";

/** Both venues for tests: a trade costs what was asked, and a request ends when the test says so. Nothing leaves the process. */
const USDC = DOLLAR_ASSETS.sui;
const id = (byte: string) => `0x${byte.repeat(32)}`;
const ACCOUNTS: Readonly<Record<AppPerpVenue, PerpAccount>> = {
  aftermath: { accountId: id("a7"), keyId: id("a8"), number: "7", initialSharedVersion: "5" }, parchment: { accountId: id("b7"), keyId: id("b8"), number: null, initialSharedVersion: "6" },
};
const TAKE_BACK_AFTER_MS = 10_000;

export function standInPerps(now: () => number) {
  const ends = new Map<string, (takeBack: string | null) => PerpEnd | null>();
  /** What lies in an account. Missing means no account, and null that the venue doesn't answer. */
  const free = new Map<AppPerpVenue, bigint | null>();
  /** Venues whose new accounts can't be read yet. */
  const unread = new Set<AppPerpVenue>();
  /** Whether a new trade allows Blast's fee first. */
  const fee = { allows: false };

  const action = (side: PerpAction["side"], exit: boolean, price: (ask: Record<string, unknown>) => PerpPriced<PerpPlan>): PerpAction => ({
    side, exit, price: async (_caller, request) => price(request as Record<string, unknown>), build: async () => { throw new Error("The port of this file builds."); },
  });
  const open = action("perp_open", false, ({ market_id, spend_usd, leverage, stop_loss_usd }) => ({
    shown: { market_id: market_id as string, spend_usd: spend_usd as string, margin_usd: spend_usd as string, leverage: leverage as number, allows_fee_bps: fee.allows ? 5 : null, setup_needed: !free.has((market_id as string).split(":")[0] as AppPerpVenue), stop_expires_at_ms: stop_loss_usd ? now() + 1_000_000 : null },
    refusal: null, spend: usdAtoms(spend_usd as string)!, least: 0n,
    plan: {
      stop: stop_loss_usd ? { executor: id("e7"), market: id("a1"), direction: "long", stopLoss: "500000000000000000", takeProfit: null, expiresAtMs: "1801002000000", salt: randomBytes(16).toString("hex"), fee: null } : null,
    },
  }));
  const close = (closing: boolean) => action("perp_close", true, ({ position_id }) => ({
    shown: {
      market_id: (position_id as string).startsWith("aftermath") ? `aftermath:${(position_id as string).split(":")[2]}` : null, position_id: position_id as string,
      closing: { share_bps: 10_000, returns_usd: "20.00", least_returns_usd: null, profit_usd: "4.00", fees_usd: "0.01", stays_usd: null, may_close_all: false },
    },
    refusal: null, plan: {}, spend: 0n, least: closing ? 19_000_000n : 0n,
  }));
  const limit = action("perp_limit", false, ({ market_id }) => ({ shown: { market_id: market_id as string }, refusal: null, plan: { spend: "5000000" }, spend: 5_000_000n, least: 0n }));
  const accounts = async () => [];
  const venues: PerpVenues = { aftermath: { actions: { open, limit_open: limit, close: close(true) }, accounts }, parchment: { actions: { open, close: close(false) }, accounts } };

  const port: PerpsPort = {
    build: async (ask): Promise<BuildResult> => ({
      payload: { type: "sui_transaction", bytes: "AA==" }, approveByMs: now() + 60_000, settledByMs: now() + 150_000, facts: {}, pay: { assetId: USDC, atoms: BigInt(ask.ownAtoms) },
      receive: { assetId: USDC, minAtoms: ask.kind === "perp_return" ? 20_000_000n : BigInt(ask.minReceiveAtoms), to: ask.sender, promised: true },
    }),
    isRequest: (venue) => venue === "parchment",
    takeBackFromMs: async () => now() + TAKE_BACK_AFTER_MS,
    end: async (_venue, digest, takeBack) => ends.get(digest)?.(takeBack) ?? null,
    made: async (venue) => (unread.has(venue) ? null : ACCOUNTS[venue]),
  };
  const holdings = Object.fromEntries(APP_PERP_VENUES.map((venue): [AppPerpVenue, ReadHoldings] => [venue, async () => {
    const atoms = free.get(venue);
    if (atoms === null) throw new Error("The venue doesn't answer.");
    return { accounts: atoms === undefined ? [] : [{ account: ACCOUNTS[venue], free: atoms, held: 0n, waiting: 0n, worth: atoms }], positions: [] };
  }])) as Record<AppPerpVenue, ReadHoldings>;
  return { venues, port, holdings, ends, free, unread, fee };
}
