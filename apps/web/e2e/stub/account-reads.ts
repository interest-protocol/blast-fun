/** What the signed-in trader's own pages read: followers, invites, history, profit, claims and payouts. */
import { socialConnectionCountsSchema, socialConnectionsSchema } from "@blast/core/modules/social/contracts/connections.ts";
import { ACCOUNT_HISTORY_PATH, accountHistorySchema, type HistoryEvent } from "@blast/core/modules/social/contracts/account-history.ts";
import { CREATOR_COMMITMENT_PATH, creatorCommitmentSchema, creatorPeekSchema } from "@blast/core/modules/social/contracts/creator-claims.ts";
import { creatorEarningsSchema } from "@blast/core/modules/social/contracts/creator-earnings.ts";
import { periodPnlWithEstimateSchema, portfolioPnlSchema, socialPnlSchema, SOCIAL_PNL_PATH, walletPnlSchema } from "@blast/core/modules/social/contracts/pnl.ts";
import { SMART_MONEY_PATH, type SmartMoneyPage } from "@blast/core/modules/social/contracts/smart-money.ts";
import { REFERRAL_INVITEES_PATH, referralInviteesSchema, referralLinkSchema, referralReceiptsSchema, referralSummarySchema, REFERRALS_PATH } from "@blast/core/modules/social/referrals/contracts.ts";
import { homeChartTradesPageSchema } from "@blast/core/modules/social/contracts/home-schemas.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { COINS, VIEWER } from "./board.ts";
import { BUSY_PEOPLE } from "./coin-market.ts";
import { checked } from "./reads.ts";
import { json, sessionOf, unauthorized, type Route, type RouteRequest } from "./route.ts";

const DAY_MS = 86_400_000;
const signedIn = (handle: Route["handle"]): Route["handle"] => (r) => sessionOf(r) ? handle(r) : unauthorized();
/** Short and long names, with and without a tick: what a list has to hold. */
const FOLLOWERS = [
  { callsign: "rho", display_name: "Rho" },
  { callsign: "aleks_whitfield", display_name: "Aleksandra Konstantinopoulou-Whitfield" },
  { callsign: "sable", display_name: null },
].map((person, at) => ({ ...person, avatar_url: null, verified: at === 1, private: false }));

function historyEvent(at: number, event: Partial<HistoryEvent> & Pick<HistoryEvent, "kind">): HistoryEvent {
  return {
    id: `history-${at}`, wallet: VIEWER.address, timestamp_ms: String(Date.now() - at * DAY_MS), digest: `${"5".repeat(42)}${at + 1}`,
    coin_type: COINS.MOON!.coinType, symbol: "MOON", decimals: 9, coin_atoms: "1234567890123456789", quote_type: SUI_COIN_TYPE, quote_atoms: "1250000000",
    quote_decimals: 9, quote_symbol: "SUI", refund_atoms: null, venue: "blast_curve", usd_value: "4.00", ...event,
  };
}

const figures = { realized_usd: "12.40", unrealized_usd: "-3.10", total_usd: "9.30" };
const pnl = {
  scope: "indexed_sale_coins", period: "since_launch", totals: figures, assets: [], history_complete: true,
  wallet_sync: { status: "ready", checkpoint: "100", as_of_ms: 1_000 },
} as const;

function pnlOf({ url }: RouteRequest) {
  const period = url.searchParams.get("period");
  if (period === "1w" || period === "1m") {
    const days = period === "1w" ? 7 : 30;
    const total = { realized_usd: "12.40", unrealized_change_usd: "-3.10", total_usd: "9.30" };
    return json(checked(periodPnlWithEstimateSchema, {
      period, start_ms: Date.now() - days * DAY_MS, end_ms: Date.now(), ...total, capital_usd: "120.00",
      daily_usd: Array.from({ length: days }, (_, day) => (day % 3 ? "1.20" : "-0.40")), estimate: { ...total, excluded: [] },
    }));
  }
  const wallet = url.searchParams.get("wallet");
  if (wallet) return json(checked(walletPnlSchema, { ...pnl, wallet }));
  if (url.searchParams.get("card") === "portfolio") return json(checked(portfolioPnlSchema, { ...pnl, card: "portfolio" }));
  return json(checked(socialPnlSchema, pnl));
}

const summary = { invited: 3, volume_usd: "48210.50", unvalued_trades: 0, referral_code: VIEWER.callsign };

export const accountRoutes: Route[] = [
  {
    method: "GET", path: `/api/social/profiles/${VIEWER.callsign}/connections`,
    handle: ({ url }) => url.searchParams.has("tab") ? json(checked(socialConnectionsSchema, { accounts: FOLLOWERS, next_cursor: null }))
      : json(checked(socialConnectionCountsSchema, { followers: FOLLOWERS.length, following: FOLLOWERS.length })),
  },
  {
    method: "GET", path: ACCOUNT_HISTORY_PATH, handle: signedIn(() => json(checked(accountHistorySchema, {
      scope: "blast_activity", next: null, events: [
        historyEvent(0, { kind: "trade_buy" }),
        historyEvent(1, { kind: "trade_sell", symbol: "SUPERLONGTICKER", usd_value: "1234567.89" }),
        historyEvent(2, { kind: "transfer_in", quote_type: null, quote_atoms: null, quote_decimals: null, quote_symbol: null, usd_value: null, venue: null }),
      ],
    }))),
  },
  { method: "GET", path: SOCIAL_PNL_PATH, handle: signedIn(pnlOf) },
  { method: "GET", path: `/api/social/profiles/${VIEWER.callsign}/pnl`, handle: pnlOf },
  {
    method: "GET", path: REFERRALS_PATH, handle: signedIn(({ url }) => {
      const view = url.searchParams.get("view");
      if (view === "link") return json(checked(referralLinkSchema, { referral_code: VIEWER.callsign }));
      return view === "receipts" ? json(checked(referralReceiptsSchema, { months: [] })) : json(checked(referralSummarySchema, summary));
    }),
  },
  {
    method: "GET", path: REFERRAL_INVITEES_PATH, handle: signedIn(() => json(checked(referralInviteesSchema, {
      next_cursor: null, invitees: FOLLOWERS.map(({ callsign, display_name }, at) => ({
        id: `00000000-0000-4000-8000-00000000000${at}`, callsign, display_name, avatar_url: null, x_handle: null, joined_at_ms: Date.now() - at * DAY_MS,
      })),
    }))),
  },
  {
    method: "GET", path: CREATOR_COMMITMENT_PATH, handle: signedIn(({ url }) => url.searchParams.get("peek") === "1"
      ? json(checked(creatorPeekSchema, { account_commitment: null, check_assignments: false }))
      : json(checked(creatorCommitmentSchema, { account_commitment: "a".repeat(64) }))),
  },
  { method: "GET", path: "/api/social/me/creator-earnings", handle: signedIn(() => json(checked(creatorEarningsSchema, { earnings: [], vestings: [], next_cursor: null }))) },
  // Two of the busy chart's traders are Smart Money, and each of its people shows their one wallet.
  {
    method: "GET", path: SMART_MONEY_PATH, handle({ url }) {
      const callsign = url.searchParams.get("callsign"), people = [...BUSY_PEOPLE];
      const accountWallets = people.flatMap(([wallet, person]) => person.callsign === callsign ? [wallet] : []);
      const wallets = url.searchParams.has("leaderboard") ? [people[4]!, people[8]!].map(([wallet]) => ({ wallet, callsign: null, avatarUrl: null, smart: true, realizedUsd: "900.00", buys: 9, sells: 9, wins: 7, losses: 2 })) : [];
      return json({
        asOfMs: Date.now(), checkpoint: "100", wallets, trades: [], next: null,
        ...(accountWallets.length && { accountWallets }),
      } satisfies SmartMoneyPage);
    },
  },
  // A wallet that launched nothing and has nothing to claim.
  ...["launch-rewards", "launches"].map((kind): Route => ({
    method: "GET", path: `/internal/public-read/api/v1/${kind === "launches" ? "" : "market/"}wallets/:address/${kind}`,
    handle: ({ params }) => json({ address: params.address, launches: [], next_cursor: null }),
  })),
  {
    method: "GET", path: "/internal/public-read/api/v1/market/creator-claims", handle({ url }) {
      const [kind, recipient] = url.searchParams.has("recipient") ? ["address", url.searchParams.get("recipient")] : ["account", url.searchParams.get("account")];
      return json({ recipient_kind: kind, recipient, launches: [], next_cursor: null });
    },
  },
  ...["/api/social/home/trades", "/api/social/me/home/trades"].map((path): Route => ({
    method: "GET", path, handle: ({ url }) => json(checked(homeChartTradesPageSchema, {
      coin_type: url.searchParams.get("coin"), from_ms: Number(url.searchParams.get("from_ms")), to_ms: Number(url.searchParams.get("to_ms")),
      min_usd: path.includes("/me/") ? null : Number(url.searchParams.get("min_usd") ?? 1_000), trades: [], truncated: false,
      as_of: { checkpoint: 100, timestamp_ms: Date.now() - 1_000, lag_ms: 1_000 },
    })),
  })),
];
