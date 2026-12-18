import { atomsValue, bxUsd, countWords, px, qty, venueName } from "@blast/core/lib/format.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/modules/social/contracts/portfolio.ts";
import type { NotificationActor, NotificationCoin, NotificationKind, NotificationPresale, SocialNotification } from "@blast/core/modules/social/contracts/notifications.ts";

/**
 * A notification's words (canonical UI §13), built at read time from the
 * stored row (`data`: the figures as of the event) and the coin and account
 * as they are now. Pure: `nowMs` is the reader's clock.
 *
 * A bonding coin produces three kinds (Jose, 2026-12-11): `follow`, what a
 * person or a coin the reader follows did (a trade, a launch, a creator
 * claim, a vesting, an airdrop; Jose, 2026-12-18), a curve graduating, and a
 * coin the reader called rising. A presale produces two, for its backers (Jose, 2026-12-17: "in case
 * of success or failure, users get notified"): `funded` when it reaches its
 * target and `claim` when its tokens or refunds are ready. The other presale
 * kinds (`fill`, `soon`, `unlock`) stay off. `referral_paid` is not about a
 * coin at all and keeps its own line.
 */

export type NotificationRow = Readonly<{
  id: string;
  kind: NotificationKind | "referral_paid";
  /** The Blast launch the event happened on; also its page (`/coin/<launch_id>`). */
  launch_id: string | null;
  occurred_at_ms: string | number;
  data: Readonly<Record<string, unknown>>;
  read: boolean;
  /** The presale the event happened on (`funded`, `claim`); also its page (`/presale/<presale_id>`). */
  presale_id?: string | null;
  sale_name?: string | null;
  sale_symbol?: string | null;
  sale_icon_url?: string | null;
  sale_token?: string | null;
  raise_target?: string | null;
  total_commitments?: string | null;
  /** The coin (`BLAST_LAUNCH_COINS`), null when no row names it. */
  coin_name: string | null;
  coin_symbol: string | null;
  coin_icon_url: string | null;
  coin_token: string | null;
  /** Where the coin trades once it graduated (`graduated`), or where a funded sale opens its pool (`funded`). */
  venue: string | null;
  /** The account that acted, while the naming rule names it (`follow` only). */
  callsign: string | null;
  display_name: string | null;
  avatar_url: string | null;
  x_handle: string | null;
  /** The account's active why on the entry (`follow` only). */
  why: string | null;
  /** The coin's latest USD price and when it was observed (`call_up` only). */
  price_usd?: string | null;
  price_as_of_ms?: string | null;
}>;

const grouped = (value: number) => Math.round(value).toLocaleString("en-US");

/** The venue's name, or null without one. */
function venueOf(venue: string | null): string | null {
  return venue ? venueName(venue) : null;
}

function first(name: string | null, callsign: string | null): string {
  const word = name?.trim().split(/\s+/)[0];
  return word || (callsign ? `@${callsign}` : "Someone you follow");
}

type NotificationLines = Readonly<{ title: string; sub: string }>;

/** A figure the write recorded as text, or null. */
function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** `atoms` of a coin with `decimals`, short (`1.2M`), or null when the write could not record either. */
function amountOf(atoms: unknown, decimals: unknown): string | null {
  const value = typeof decimals === "number" ? atomsValue(text(atoms), decimals) : null;
  return value === null || !Number.isFinite(value) || value <= 0 ? null : qty(value);
}

/** An amount of the row's coin with its symbol (`1.2M MRDN`), or null. */
function coinAmount(row: NotificationRow): string | null {
  const amount = amountOf(row.data.m, row.data.md);
  if (amount === null) return null;
  return row.coin_symbol ? `${amount} ${row.coin_symbol}` : amount;
}

/**
 * Who acted: the person by their first name while the naming rule names them,
 * else the coin's dev, else a wallet. A coin's follower gets its dev's actions
 * whether or not the dev has a public Blast account, so the row never assumes
 * one.
 */
function actorName(row: NotificationRow): string {
  if (row.callsign) return first(row.display_name, row.callsign);
  return row.data.dev === true ? "The dev" : "A wallet";
}

/**
 * A trade: the tape and ticker's grammar (R3-05), in dollars at the trade's
 * own time. A curve buy is "blasted"; a venue buy is "bought"; a sell is
 * "sold".
 */
function tradeTitle(row: NotificationRow, who: string, name: string): string {
  const usd = text(row.data.usd) === null ? null : Number(row.data.usd);
  const dollars = usd !== null && Number.isFinite(usd) ? bxUsd(usd) : null;
  if (row.data.side === "sell") return dollars ? `${who} sold ${dollars} of ${name}` : `${who} sold ${name}`;
  if (row.data.dex === true) return dollars ? `${who} bought ${dollars} of ${name}` : `${who} bought ${name}`;
  return dollars ? `${who} blasted ${dollars} into ${name}` : `${who} blasted into ${name}`;
}

/** The creator fees a claim took (`12.5 SUI`), or null when the write could not record them. */
function feesOf(row: NotificationRow): string | null {
  const fees = amountOf(row.data.q, row.data.qd);
  const symbol = text(row.data.qs);
  return fees && symbol ? `${fees} ${symbol}` : fees;
}

/** Everything else a followed person or a followed coin's dev does (`data.action`). What moved is its amount, else the coin. */
function actionTitle(row: NotificationRow, who: string, name: string): string {
  const what = coinAmount(row) ?? name;
  switch (row.data.action) {
    case "launch":
      return `${who} launched ${name}`;
    case "creator_fees": {
      const fees = feesOf(row);
      return fees ? `${who} claimed ${fees} in creator fees from ${name}` : `${who} claimed creator fees from ${name}`;
    }
    case "creator_caps":
      return `${who} claimed the creator caps of ${name}`;
    case "vest":
      return `${who} locked ${what} in vesting`;
    case "vest_claim":
      return `${who} claimed ${what} from vesting`;
    case "airdrop":
      return `${who} airdropped ${what} to ${typeof row.data.n === "number" ? countWords(row.data.n, "wallet", "wallets") : "wallets"}`;
    case "transfer":
      return `${who} sent ${what} to another wallet`;
    default:
      return tradeTitle(row, who, name);
  }
}

/**
 * Something a person the reader follows, or a coin the reader follows, did
 * (`follow`): one row per event, whichever follow brought it. Their why
 * carries the second line when they wrote one on a trade; otherwise a named
 * dev's row says whose dev they are, because a coin's follower may not know
 * them. Without either the row stays one line rather than inventing a figure
 * the write did not record.
 */
function followLines(row: NotificationRow, name: string): NotificationLines {
  const title = actionTitle(row, actorName(row), name);
  if (row.why) return { title, sub: `“${row.why}”` };
  return { title, sub: row.callsign && row.data.dev === true && row.data.action !== "launch" ? `${name}’s dev` : "" };
}

/** A curve that filled: the coin trades on a pool from here. */
function graduatedLines(row: NotificationRow, name: string): NotificationLines {
  const venue = venueOf(row.venue);
  return { title: `${name} graduated`, sub: venue ? `Now trading on ${venue}` : "Now trading" };
}

/** A coin the reader called, past a threshold over their entry. */
function callUpLines(row: NotificationRow, name: string, nowMs: number): NotificationLines {
  // t: the threshold crossed (percent over the entry); e: the entry price; p: the price that crossed it.
  const entry = Number(row.data.e);
  const live = row.price_usd != null && row.price_as_of_ms != null && nowMs - Number(row.price_as_of_ms) <= PORTFOLIO_PRICE_MAX_AGE_MS
    ? Number(row.price_usd)
    : null;
  const called = Number.isFinite(entry) && entry > 0 ? `Called at ${px(entry)}` : null;
  const now = live !== null && Number.isFinite(live) && live > 0 ? `now ${px(live)}` : null;
  return {
    title: `${row.coin_symbol || name} is up ${grouped(Number(row.data.t))}% since your call`,
    sub: [called, now].filter(Boolean).join(" · "),
  };
}

/** A backed presale reached its target: Blast's keeper opens its pool next. */
function fundedLines(row: NotificationRow, name: string): NotificationLines {
  const raised = Number(row.total_commitments ?? 0);
  const target = Number(row.raise_target ?? 0);
  const venue = venueOf(row.venue);
  const trading = venue ? `trading opens on ${venue}` : "trading opens soon";
  const over = target > 0 ? raised / target : 0;
  return {
    title: `${name} is funded`,
    sub: over >= 1.005 ? `${over.toFixed(over >= 10 ? 0 : 1)}× oversubscribed · ${trading}` : trading.charAt(0).toUpperCase() + trading.slice(1),
  };
}

/** A backed presale launched (tokens to claim) or was cancelled (refunds to claim). */
function claimLines(row: NotificationRow, name: string): NotificationLines {
  if (row.data.refund === true) return { title: `${name} didn’t reach its target`, sub: "Your refund is ready to claim" };
  return { title: `${name} launched`, sub: `Your ${row.sale_symbol ? `$${row.sale_symbol}` : "tokens"} are ready to claim` };
}

function lines(row: NotificationRow, nowMs: number): NotificationLines {
  const name = row.coin_name ?? row.sale_name ?? "A coin";
  switch (row.kind) {
    case "follow": return followLines(row, name);
    case "graduated": return graduatedLines(row, name);
    case "call_up": return callUpLines(row, name, nowMs);
    case "funded": return fundedLines(row, name);
    case "claim": return claimLines(row, name);
    case "referral_paid": return { title: "We contributed your share", sub: "" };
    // `fill`, `soon` and `unlock` are no longer written and the reads leave them out.
    default: return { title: name, sub: "" };
  }
}

/** Where a row opens: the invite page for a payout, the coin for a launch, the sale for a presale event. */
function hrefOf(row: NotificationRow): string {
  if (row.kind === "referral_paid") return "/invites";
  if (row.launch_id !== null) return `/coin/${row.launch_id}`;
  // The reads return no row without a launch or a shown sale but a referral's,
  // so `/` is unreachable; it is here because a dead `/coin/null` must not be
  // what a reader taps if that ever stops being true.
  return row.presale_id ? `/presale/${row.presale_id}` : "/";
}

/** The published notification for a stored row. */
export function renderNotification(row: NotificationRow, nowMs: number): SocialNotification {
  const coin: NotificationCoin | null =
    row.launch_id === null || row.coin_name === null
      ? null
      : { coin_key: row.launch_id, coin_type: row.coin_token ?? undefined, name: row.coin_name, symbol: row.coin_symbol ?? "", icon_url: row.coin_icon_url ?? "" };
  const presale: NotificationPresale | null =
    coin === null && row.presale_id && row.sale_name != null
      ? { presale_id: row.presale_id, name: row.sale_name, symbol: row.sale_symbol ?? "", icon_url: row.sale_icon_url ?? "", coin_type: row.sale_token ?? undefined }
      : null;
  const actor: NotificationActor | null =
    row.kind === "follow" && row.callsign
      ? { callsign: row.callsign, display_name: row.display_name, avatar_url: row.avatar_url, verified: row.x_handle !== null }
      : null;
  const { title, sub } = lines(row, nowMs);
  return {
    id: row.id,
    // A payout keeps `funded`, which draws a check in the info tone. Sending
    // `graduated` instead gave "We contributed your share" the up arrow a
    // risen coin gets, and no coin graduated.
    kind: row.kind === "referral_paid" ? "funded" : row.kind,
    title,
    sub,
    occurred_at_ms: Number(row.occurred_at_ms),
    read: row.read,
    href: hrefOf(row),
    presale,
    coin,
    actor,
  };
}
