import { z } from "zod";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { APP_QUOTE_ID_MAX, appOrderAssetSchema } from "@blast/core/modules/social/contracts/app-orders.ts";
import {
  APP_PERP_SIDES, APP_PERP_VENUES, type AppPerpAction, type AppPerpQuote, type AppPerpQuoteRequest, type AppPerpRefusal, type AppPerpShown, type AppPerpVenue,
} from "@blast/core/modules/social/contracts/app-perps.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { APP_CONTRACTS } from "@blast/core/modules/sponsor/app-contracts.ts";
import { openToken, sealToken } from "@blast/server/lib/sealed-token.ts";

import { usdText } from "../amounts.ts";
import { DOLLAR_ASSETS } from "../chains.ts";
import type { AppOrderSettings } from "../config.ts";
import { QUOTE_LIFETIME_MS, type QuoteCaller } from "../quotes.ts";
import { blastCostSince, heldAtoms, type OrderTerms, type PerpShownOrder, type StepAsk } from "../store.ts";
import type { ReadyWallet } from "../wallets.ts";
import type { PerpAction, PerpPlan, PerpPriced } from "./actions.ts";
import type { PerpVenues } from "./port.ts";

const PREFIX = "p1.";
export const APP_PERP_QUOTE_KEY_PURPOSE = "blast-app-perp-quote:v1";
const NEXT_READ_MS = 5_000;
const DAY_MS = 86_400_000;
/** What Blast pays, in millionths of a dollar: a trade is free as on spot, a stop's deposit and any other change are counted. */
const STOP_COST = 2_000n;
const CHANGE_COST = 15_000n;

const USDC = DOLLAR_ASSETS.sui;
const ASSET: OrderTerms["asset"] = { asset_id: USDC, chain: "sui", kind: "coin", symbol: "USDC", decimals: 6 };
type Name = AppPerpAction;
/** What makes something new, so a venue's switch stops it. */
const OPENS: readonly Name[] = ["open", "increase", "flip", "limit_open"];
/** What puts more of a person's money at risk. */
const ADDS: readonly Name[] = [...OPENS, "add_margin"];

const whole = z.string().regex(/^\d{1,39}$/);
const sealedSchema = z.object({
  accountId: z.string(), expiresAtMs: z.number(), side: z.enum(APP_PERP_SIDES), exit: z.boolean(),
  wallet: z.object({ walletId: z.string(), address: z.string() }), contractsVersion: z.number().int(),
  venue: z.enum(APP_PERP_VENUES), action: z.string(), plan: z.record(z.string(), z.unknown()), shown: z.record(z.string(), z.unknown()),
  asset: appOrderAssetSchema, spend: whole, least: whole, cost: whole,
});
type Sealed = z.infer<typeof sealedSchema>;

export type PerpQuoteDependencies = Readonly<{
  /** The primary: an order made a moment ago holds dollars. */
  database: () => ReadableDatabase;
  settings: () => AppOrderSettings;
  venues: () => PerpVenues;
  /** USDC atoms in the wallet, or null when Sui doesn't answer. */
  dollars: (address: string, signal: AbortSignal) => Promise<bigint | null>;
  key: () => Buffer;
  now: () => number;
}>;
/** What an order needs from the price the person tapped. */
export type OpenedPerpQuote = Readonly<{ side: Sealed["side"]; exit: boolean; terms: OrderTerms; ask: StepAsk & Readonly<{ kind: "perp_trade" }> }>;

export const isPerpQuote = (quoteId: string) => quoteId.startsWith(PREFIX);

const NOT_SHOWN: Omit<AppPerpShown, "action"> = {
  market_id: null, position_id: null, direction: null, leverage: null, spend_usd: "0.00", margin_usd: null, max_size_usd: null, size_usd: null, size: null, price_usd: null, worst_price_usd: null,
  price_limit: null, fees: null, liquidation: null, most_you_can_lose_usd: null, max_payout_usd: null, before: null, after: null, closing: null, opening: null, removes: null,
  stop_loss_usd: null, take_profit_usd: null, stop_expires_at_ms: null, waiting: null, returns_usd: null, least_returns_usd: null, max_take_out_usd: null, exact: null, setup_needed: false, allows_fee_bps: null,
};

/** The price of anything a person does with perps, on both venues, and the order it becomes. */
export function createPerpQuotes({ database, settings, venues, dollars, key, now }: PerpQuoteDependencies) {
  async function venueOf(request: AppPerpQuoteRequest["request"], wallet: ReadyWallet, signal: AbortSignal): Promise<AppPerpVenue | null> {
    if ("market_id" in request) return request.market_id.startsWith("parchment:") ? "parchment" : "aftermath";
    if ("position_id" in request) return request.position_id.startsWith("parchment:") ? "parchment" : "aftermath";
    if (request.action !== "withdraw") return "aftermath";
    const all = await Promise.allSettled(APP_PERP_VENUES.map(async (venue) => (await venues()[venue].accounts(wallet.address, signal)).some(({ accountId }) => accountId === request.account_id)));
    const at = all.findIndex((found) => found.status === "fulfilled" && found.value);
    if (at >= 0) return APP_PERP_VENUES[at]!;
    // A venue that didn't answer is not a venue without this account.
    const failed = all.find((found) => found.status === "rejected");
    if (failed) throw failed.reason;
    return null;
  }

  /** Why this person may not do it here and now, whatever its price is. A way out is never closed. */
  async function closed(caller: QuoteCaller, venue: AppPerpVenue, action: Name): Promise<AppPerpRefusal | null> {
    const { perps } = settings();
    if (!perps || (OPENS.includes(action) && !perps[venue].open)) return { code: "perps_off" };
    if (action === "limit_open" && !perps.aftermath.limit) return { code: "limit_off" };
    if (perps.countries_off.length > 0 && (caller.country === null || perps.countries_off.includes(caller.country))) return { code: "perps_region" };
    const { rows } = await database().read("SELECT 1 FROM social_app_perp_terms WHERE account_id = $1 AND version = $2", [caller.accountId, perps.terms_version]);
    return rows.length > 0 ? null : { code: "perps_terms", terms_version: perps.terms_version };
  }

  function tooMuch(action: Name, { shown, spend, leverageBefore }: PerpPriced<PerpPlan>): AppPerpRefusal | null {
    const { perps } = settings();
    if (perps && action === "set_leverage") {
      // Less than now is always fine, also when it is still more than our own most.
      const most = perps.max_leverage;
      return most !== null && (shown.leverage ?? 0) > most && (shown.leverage ?? 0) > (leverageBefore ?? 0) ? { code: "perps_leverage", most } : null;
    }
    if (!perps || !ADDS.includes(action)) return null;
    const margin = Number(shown.after?.margin_usd ?? shown.margin_usd ?? 0);
    const most = usdText(perps.max_margin_usd);
    if (spend > perps.max_margin_usd || margin > Number(most)) return { code: "too_large", most_usd: most };
    return perps.max_leverage !== null && (shown.leverage ?? 0) > perps.max_leverage ? { code: "perps_leverage", most: perps.max_leverage } : null;
  }

  async function short(caller: QuoteCaller, wallet: ReadyWallet, spend: bigint): Promise<AppPerpRefusal | null> {
    if (spend === 0n) return null;
    const [balance, held] = await Promise.all([dollars(wallet.address, caller.signal).catch(() => null), heldAtoms(database(), caller.accountId, USDC)]);
    if (balance === null) return { code: "balance_unknown", chain: "sui" };
    const free = balance > held.atoms ? balance - held.atoms : 0n;
    if (free >= spend) return null;
    return held.orderId !== null ? { code: "order_open", order_id: held.orderId } : { code: "not_enough_dollars", available_usd: usdText(free) };
  }

  const isExit = (action: PerpAction, request: AppPerpQuoteRequest["request"]) =>
    action.exit || (request.action === "set_stop" && request.stop_loss_usd === null && request.take_profit_usd === null);
  const costOf = (name: Name, exit: boolean, { shown }: PerpPriced<PerpPlan>) =>
    exit ? 0n : OPENS.includes(name) ? (shown.stop_expires_at_ms ? STOP_COST : 0n) : CHANGE_COST;
  const paidToday = async (accountId: string, cost: bigint): Promise<AppPerpRefusal | null> =>
    cost > 0n && (await blastCostSince(database(), accountId, now() - DAY_MS)) + cost > settings().daily_network_cost_usd ? { code: "network_fee_unavailable" } : null;

  return Object.freeze({
    async price(caller: QuoteCaller, { contractsVersion, request }: AppPerpQuoteRequest): Promise<AppPerpQuote> {
      const name = request.action;
      const answer = (shown: Partial<AppPerpShown>, refusal: AppPerpRefusal | null): AppPerpQuote =>
        ({ ...NOT_SHOWN, ...shown, action: name, quote_id: null, expires_at_ms: null, can_order: false, refusal, next_read_ms: NEXT_READ_MS });
      const wallet = caller.wallets.get("sui");
      if (!wallet) throw new SocialRouteError("wallet_missing", { extra: { chain: "sui" } });
      const venue = await venueOf(request, wallet, caller.signal);
      if (!venue) return answer({}, { code: "already_gone" });
      const action = venues()[venue].actions[name];
      if (!action) throw new SocialRouteError("invalid_request");
      const exit = isExit(action, request);
      const listed = APP_CONTRACTS.get(contractsVersion)?.sui.perps?.find((each) => each.venue === venue);
      if (!listed) return answer({}, { code: "app_update_needed" });
      if (!settings().perps && !exit) return answer({}, { code: "perps_off" });

      const [off, priced] = await Promise.all([
        exit ? null : closed(caller, venue, name),
        action.price({ accountId: caller.accountId, wallet, listedFee: listed.blast_fee, signal: caller.signal }, request),
      ]);
      const cost = costOf(name, exit, priced);
      const refusal = off ?? priced.refusal ?? tooMuch(name, priced) ?? await short(caller, wallet, priced.spend) ?? await paidToday(caller.accountId, cost);
      const shown: AppPerpShown = { ...NOT_SHOWN, ...priced.shown, action: name };
      if (refusal || !priced.plan) return answer(shown, refusal ?? { code: "already_gone" });
      const expiresAtMs = now() + QUOTE_LIFETIME_MS;
      const sealed: Sealed = {
        accountId: caller.accountId, expiresAtMs, side: action.side, exit, wallet: { walletId: wallet.walletId, address: wallet.address }, contractsVersion,
        venue, action: name, plan: priced.plan, shown, asset: ASSET, spend: String(priced.spend), least: String(priced.least), cost: String(cost),
      };
      const quoteId = sealToken(key(), PREFIX, sealed);
      if (quoteId.length > APP_QUOTE_ID_MAX) return answer(shown, { code: "too_large" });
      return { ...answer(shown, null), quote_id: quoteId, expires_at_ms: expiresAtMs, can_order: true };
    },

    /** Opens a price that a person ordered. The switches, the country and the terms are asked again. */
    async open(caller: QuoteCaller, quoteId: string): Promise<OpenedPerpQuote> {
      const sealed = sealedSchema.safeParse(openToken(key(), PREFIX, quoteId, APP_QUOTE_ID_MAX)).data;
      if (!sealed || sealed.accountId !== caller.accountId || now() >= sealed.expiresAtMs) throw new SocialRouteError("quote_expired");
      if (caller.wallets.get("sui")?.address !== sealed.wallet.address) throw new SocialRouteError("quote_expired");
      const action = sealed.action as Name;
      if (!sealed.exit && await closed(caller, sealed.venue, action)) throw new SocialRouteError("quote_expired");
      const shown: PerpShownOrder = { ...(sealed.shown as AppPerpShown), venue: sealed.venue, returned_usd: null };
      const blast = shown.fees?.blast;
      return {
        side: sealed.side, exit: sealed.exit,
        terms: {
          asset: sealed.asset, multiplier: null, spendUsd: sealed.spend === "0" ? null : usdText(BigInt(sealed.spend)), perp: shown,
          accepted: {
            min_atoms: sealed.least === "0" ? null : sealed.least, min_usd: sealed.least === "0" ? null : usdText(BigInt(sealed.least)), slippage_bps: null,
            fees: { blast: { bps: blast?.bps ?? 0, usd: blast?.usd ?? "0.00" }, moving: { usd: "0.00", max_usd: "0.00" }, network: { usd: "0.00", payer: "blast" }, launchpad: null, creator: null },
          },
        },
        ask: {
          kind: "perp_trade", chain: "sui", walletId: sealed.wallet.walletId, sender: sealed.wallet.address, ownAtoms: sealed.spend, blastCostUsd: sealed.cost, contractsVersion: sealed.contractsVersion,
          venue: sealed.venue, action, plan: sealed.plan, payAssetId: USDC, minReceiveAtoms: sealed.least,
        },
      };
    },
  });
}
export type PerpQuotes = ReturnType<typeof createPerpQuotes>;
