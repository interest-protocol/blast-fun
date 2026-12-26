import { atomsText, atomsValue, bxUsd, countWords, dollarsText, fillPercent, px, qm, qty, readsInCoin, timeLeft, utc, venueName } from "@blast/core/lib/format.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/modules/social/contracts/portfolio.ts";
import { saleLifecycleAt } from "@blast/core/modules/social/contracts/presales.ts";
import { vestingDurationText } from "@blast/core/modules/social/contracts/vesting.ts";
import type { ReferralPaymentAsset } from "@blast/core/modules/social/referrals/contracts.ts";
import type { NotificationActor, NotificationKind, NotificationPresale, SocialNotification } from "@blast/core/modules/social/contracts/notifications.ts";

/**
 * A notification's words (canonical UI §13, copy verbatim where the design
 * shows it), built at read time from the stored row (`data`: the figures as
 * of the event) and the current sale and account. Pure: `nowMs` is the
 * reader's clock.
 */

const DAY = 86_400_000;
const HOUR = 3_600_000;
const MINUTE = 60_000;
/** A month for vesting figures: a year over twelve. */
const MONTH = (365.25 * DAY) / 12;

export type NotificationRow = Readonly<{
  id: string;
  kind: NotificationKind | "referral_paid";
  presale_id: string | null;
  launch_id?: string | null;
  coin_type?: string | null;
  coin_name?: string | null;
  coin_symbol?: string | null;
  coin_icon_url?: string | null;
  occurred_at_ms: string | number;
  data: Readonly<Record<string, unknown>>;
  read: boolean;
  /** The sale (`chain_read_v1.presales`), null when the view has no row for it. */
  sale_name: string | null;
  sale_symbol: string | null;
  sale_icon_url: string | null;
  sale_token?: string;
  quote_decimals: number | null;
  /** R3-40: the sale's quote (`USDC`, `SUI`): a SUI sale's amounts read in SUI. */
  quote_symbol?: string | null;
  lifecycle: string | null;
  start_ms: string | null;
  end_ms: string | null;
  raise_target: string | null;
  total_commitments: string | null;
  venue: string | null;
  /** The followed account (`follow` only). */
  callsign: string | null;
  display_name: string | null;
  avatar_url: string | null;
  verified?: boolean | null;
  /** The account's active why on the entry (`follow` only). */
  why: string | null;
  /** The sale coin's latest USD price and when it was observed (`call_up` only). */
  price_usd?: string | null;
  price_as_of_ms?: string | null;
  /** What the month's referral payment sent (`referral_paid` in the grouped read), null when none is recorded. */
  paid?: readonly Pick<ReferralPaymentAsset, "symbol" | "decimals" | "amount_atoms">[] | null;
}>;

const grouped = (value: number) => Math.round(value).toLocaleString("en-US");

/** Quote atoms in dollars (USDC ≈ 1 USD), or null when either part is missing. */
function quoteUsd(atoms: unknown, decimals: number | null): number | null {
  if (typeof atoms !== "string" || !/^[0-9]{1,40}$/.test(atoms) || decimals === null) return null;
  return Number(atoms) / 10 ** decimals;
}

/** The row's quote as the formatters take it, or null without one. */
function quoteOfRow(row: NotificationRow) {
  return row.quote_symbol && row.quote_decimals !== null ? { symbol: row.quote_symbol, decimals: row.quote_decimals } : null;
}

/**
 * R3-40: the viewer's own quote atoms (`c`) — whole dollars for a USDC sale
 * (`$100`; cents under a dollar), the coin for a SUI sale (`125 SUI`, the gate's `qm`,
 * exact: the row holds no dollar figure for it, and its SUI units are not
 * dollars) — or null when missing or zero.
 */
function saleAmount(row: NotificationRow, atoms: unknown): string | null {
  const quote = quoteOfRow(row);
  if (readsInCoin(quote)) {
    if (typeof atoms !== "string" || !/^[0-9]{1,40}$/.test(atoms) || /^0+$/.test(atoms)) return null;
    return qm(quote, { usd: null, atoms });
  }
  const dollars = quoteUsd(atoms, row.quote_decimals);
  return dollars !== null && dollars > 0 ? dollarsText(dollars) : null;
}

/** Time left in words, rounded down: `6 hours`, `2 days`, `14 minutes`. */
export function timeLeftWords(ms: number): string {
  if (ms >= 2 * DAY) return `${Math.floor(ms / DAY)} days`;
  if (ms >= 2 * HOUR) return `${Math.floor(ms / HOUR)} hours`;
  if (ms >= HOUR) return "1 hour";
  if (ms >= 2 * MINUTE) return `${Math.floor(ms / MINUTE)} minutes`;
  return "1 minute";
}

/** How far ahead an unlock is: `3 months`, `2 weeks`, `5 days`, `4 hours`. */
export function untilWords(ms: number): string {
  if (ms >= 60 * DAY) return `${Math.round(ms / MONTH)} months`;
  if (ms >= 14 * DAY) return `${Math.round(ms / (7 * DAY))} weeks`;
  if (ms >= 2 * DAY) return `${Math.round(ms / DAY)} days`;
  if (ms >= 2 * HOUR) return `${Math.round(ms / HOUR)} hours`;
  if (ms >= HOUR) return "1 hour";
  if (ms >= 2 * MINUTE) return `${Math.round(ms / MINUTE)} minutes`;
  return ms >= MINUTE ? "1 minute" : "less than a minute";
}

/** The venue's name, or null without one. */
function venueOf(venue: string | null): string | null {
  return venue ? venueName(venue) : null;
}

/** `1.25×`: up to two places, trailing zeros dropped. */
function multiple(value: number): string {
  return `${String(Number(value.toFixed(2)))}×`;
}

function first(name: string | null, callsign: string | null): string {
  const word = name?.trim().split(/\s+/)[0];
  return word || (callsign ? `@${callsign}` : "Someone you follow");
}

/** The sale's state now, for a line with nothing else to say. */
function saleStatus(row: NotificationRow, nowMs: number): string {
  const raised = Number(row.total_commitments ?? 0);
  const target = Number(row.raise_target ?? 0);
  const end = Number(row.end_ms ?? 0);
  switch (saleLifecycleAt(row.lifecycle ?? "", Number(row.start_ms ?? 0), nowMs)) {
    case "open":
      return end > nowMs ? `${fillPercent(raised, target)}% filled · ${timeLeft(end - nowMs)} left` : `${fillPercent(raised, target)}% filled`;
    case "pending":
      return row.start_ms ? `Opens ${utc(Number(row.start_ms))}` : "Opening soon";
    case "funded":
      return "Funded";
    case "migrated":
      return "Trading";
    case "cancelled":
      return "Cancelled";
    default:
      return "";
  }
}

type NotificationLines = Readonly<{ title: string; sub: string }>;

function fillLines(row: NotificationRow, name: string, youHave: string | null): NotificationLines {
  const data = row.data;
  const value = Number(data.v);
  const title = data.m === "filled" ? `${name} is ${value}% filled` : `${name} passed ${grouped(value)} backers`;
  const end = Number(row.end_ms ?? 0);
  const left = end > Number(row.occurred_at_ms) ? `${timeLeftWords(end - Number(row.occurred_at_ms))} remained when sent` : null;
  const filled = data.m !== "filled" && Number.isFinite(Number(data.pct)) ? `${Number(data.pct)}% filled` : null;
  return { title, sub: [youHave ?? filled, left].filter(Boolean).join(" · ") };
}

/** A figure the write recorded as text, or null. */
function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** `atoms` of a coin with `decimals` (`18,400`, `2.1M`), or null when the write could not record either. */
function amountOf(atoms: unknown, decimals: unknown): string | null {
  const value = typeof decimals === "number" ? atomsValue(text(atoms), decimals) : null;
  return value === null || !Number.isFinite(value) || value <= 0 ? null : qty(value);
}

/** An amount of the row's coin with its symbol (`2.1M MRDN`), or null. */
function coinAmount(row: NotificationRow): string | null {
  const amount = amountOf(row.data.m, row.data.md);
  const symbol = row.coin_symbol || row.sale_symbol;
  return amount && symbol ? `${amount} ${symbol}` : amount;
}

/** The creator fees a claim took (`12.5 SUI`), or null when the write could not record them. */
function feesOf(row: NotificationRow): string | null {
  const fees = amountOf(row.data.q, row.data.qd);
  const symbol = text(row.data.qs);
  return fees && symbol ? `${fees} ${symbol}` : fees;
}

/**
 * Who acted on a coin: the person by their first name while the naming rule
 * names them, else the coin's dev or launcher (a coin's follower gets their
 * actions whether or not they have a public Blast account), else the person
 * followed: anything else reached the reader through an account follow.
 */
function coinActor(row: NotificationRow): string {
  if (row.callsign) return first(row.display_name, row.callsign);
  const role = coinRole(row);
  return role ? `The ${role}` : "Someone you follow";
}

/** What the person who acted is to the coin: its dev, its launcher once somebody else is the dev, or nothing. */
function coinRole(row: NotificationRow): "dev" | "launcher" | null {
  if (row.data.dev === true) return "dev";
  return row.data.launcher === true ? "launcher" : null;
}

/** A coin trade: "bought" or "sold", in dollars at the trade's own time when the write had them. */
function coinTradeTitle(row: NotificationRow, who: string, name: string): string {
  const usd = text(row.data.usd) === null ? null : Number(row.data.usd);
  const verb = row.data.side === "sell" ? "sold" : "bought";
  const amount = usd !== null && Number.isFinite(usd) && usd > 0 ? `${bxUsd(usd)} of ` : "";
  return `${who} ${verb} ${amount}${name}`;
}

/** What somebody did with a coin (`data.action`; none is a trade). What moved is its amount, else the coin. */
function coinActionTitle(row: NotificationRow, who: string, name: string): string {
  const what = coinAmount(row) ?? name;
  switch (row.data.action) {
    case "launch":
      return `${who} launched ${name}`;
    case "creator_fees": {
      const fees = feesOf(row);
      return fees ? `${who} claimed ${fees} in creator fees from ${name}` : `${who} claimed creator fees from ${name}`;
    }
    case "creator_caps":
      return `${who} claimed the creator rights of ${name}`;
    case "vest":
      return `${who} locked ${what} in vesting`;
    case "vest_claim":
      return `${who} claimed ${what} from vesting`;
    case "airdrop":
      return `${who} airdropped ${what} to ${typeof row.data.n === "number" ? countWords(row.data.n, "wallet", "wallets") : "wallets"}`;
    case "transfer":
      return `${who} sent ${what} to another wallet`;
    default:
      return coinTradeTitle(row, who, name);
  }
}

/**
 * Something a person the reader follows, or a coin the reader follows, did
 * (`follow`). On a coin: their why carries the second line when they wrote
 * one; otherwise a named dev's row says whose dev they are, because a coin's
 * follower may not know them.
 */
function followLines(row: NotificationRow, name: string, nowMs: number): NotificationLines {
  const usd = typeof row.data.usd === "string" && row.data.usd !== "" ? Number(row.data.usd) : null;
  const who = first(row.display_name, row.callsign);
  // A sale's row that names neither side nor action is a commit to it (`COIN_ROW` in `store.ts`); any other is about a coin.
  if (row.launch_id || row.data.side || row.data.action) {
    const title = coinActionTitle(row, coinActor(row), name);
    if (row.why) return { title, sub: `“${row.why}”` };
    const role = row.data.action === "launch" ? null : coinRole(row);
    return { title, sub: row.callsign && role ? `${name}’s ${role}` : "" };
  }
  // Dollars at the commit's own time, shared with the tape and ticker's grammar (R3-05).
  const title = usd !== null && Number.isFinite(usd) ? `${who} blasted ${bxUsd(usd)} into ${name}` : `${who} blasted into ${name}`;
  return { title, sub: row.why ? `“${row.why}”` : saleStatus(row, nowMs) };
}

function fundedLines(row: NotificationRow, name: string): NotificationLines {
  const raised = Number(row.total_commitments ?? 0);
  const target = Number(row.raise_target ?? 0);
  const venue = venueOf(row.venue);
  const ratio = target > 0 ? raised / target : 0;
  const trading = venue ? `trading opens on ${venue}` : "trading opens soon";
  return {
    title: `${name} is funded`,
    sub: ratio >= 1.005 ? `${multiple(ratio)} oversubscribed · ${trading}` : trading.charAt(0).toUpperCase() + trading.slice(1),
  };
}

function soonLines(row: NotificationRow, name: string, youHave: string | null, nowMs: number): NotificationLines {
  if (row.data.at === "closes") {
    const status = row.lifecycle === "open" ? `${fillPercent(Number(row.total_commitments ?? 0), Number(row.raise_target ?? 0))}% filled` : saleStatus(row, nowMs);
    return { title: `Last hour for ${name}`, sub: [youHave, status].filter(Boolean).join(" · ") };
  }
  if (row.data.at === "open") {
    const live = row.lifecycle === "open" && nowMs < Number(row.end_ms ?? 0);
    return { title: live ? `${name} is open` : `${name} opened`, sub: saleStatus(row, nowMs) };
  }
  // Rows written before 2026-12-23, an hour before the sale opened.
  return {
    // A pending sale's start is 0 until it opens (blast-infra T-034).
    title: Number(row.start_ms) > 0 ? `${name} opens ${utc(Number(row.start_ms))}` : `${name} opens soon`,
    sub: "You asked to be notified",
  };
}

function unlockLines(row: NotificationRow, name: string, nowMs: number): NotificationLines {
  // s: first unlock; v: vesting start (older rows have no cliff); e: end.
  const unlock = Number(row.data.s);
  const start = row.data.v === undefined ? unlock : Number(row.data.v);
  const durationMs = Number(row.data.e) - start;
  return {
    title: unlock > nowMs ? `${name} team unlock in ${untilWords(unlock - nowMs)}` : `${name} team tokens are unlocking`,
    sub: Number.isFinite(durationMs) && durationMs > 0 ? `Linear over ${vestingDurationText(durationMs)} from launch` : "View the vesting schedule",
  };
}

function callUpLines(row: NotificationRow, name: string, nowMs: number): NotificationLines {
  // t: the threshold crossed (percent over the entry); e: the entry price; p: the price that crossed it.
  const entry = Number(row.data.e);
  const live = row.price_usd != null && row.price_as_of_ms != null && nowMs - Number(row.price_as_of_ms) <= PORTFOLIO_PRICE_MAX_AGE_MS
    ? Number(row.price_usd)
    : null;
  const called = Number.isFinite(entry) && entry > 0 ? `Called at ${px(entry)}` : null;
  const now = live !== null && Number.isFinite(live) && live > 0 ? `now ${px(live)}` : null;
  return {
    title: `${row.sale_symbol || name} is up ${grouped(Number(row.data.t))}% since your call`,
    sub: [called, now].filter(Boolean).join(" · "),
  };
}

/** The coin trades on a pool from now on: its curve filled, or its sale is over. */
function graduatedLines(row: NotificationRow, name: string): NotificationLines {
  const venue = venueOf(text(row.data.venue));
  if (!row.launch_id) return { title: `${name} is trading`, sub: venue ? `On ${venue}` : "" };
  return { title: `${name} bonded`, sub: venue ? `Now trading on ${venue}` : "" };
}

/** What a referral payment sent: `1.74 USDC`, or `1.74 USDC and 2 more`; under a cent it reads `<0.01 USDC`. */
function paidWords([first, ...more]: NonNullable<NotificationRow["paid"]>): string {
  if (!first) return "";
  const atoms = first.amount_atoms;
  const amount = qm(first, { usd: atomsText(atoms, first.decimals), atoms }, 2);
  return more.length ? `${amount} and ${more.length} more` : amount ?? "";
}

function lines(row: NotificationRow, nowMs: number): NotificationLines {
  const name = row.launch_id ? row.coin_name || row.coin_symbol || "A coin" : row.sale_name ?? "A presale";
  const mine = saleAmount(row, row.data.c);
  const youHave = mine !== null ? `You have ${mine} in` : null;
  switch (row.kind) {
    case "graduated": return graduatedLines(row, name);
    case "fill": return row.launch_id
      ? { title: `${name} reached ${row.data.progress}% of its bonding target`, sub: "" }
      : fillLines(row, name, youHave);
    case "follow": return followLines(row, name, nowMs);
    case "claim":
      if (row.data.refund === true) {
        return { title: `Refunds are open for ${name}`, sub: mine !== null ? `Your ${mine} refund is ready` : "Your refund is ready" };
      }
      return { title: `Claims are open for ${name}`, sub: `Your ${row.sale_symbol ?? "tokens"} are ready` };
    case "funded": return fundedLines(row, name);
    case "soon": return soonLines(row, name, youHave, nowMs);
    case "unlock": return unlockLines(row, name, nowMs);
    case "call_up": return callUpLines(row, name, nowMs);
    case "referral_paid": return { title: "We contributed your share", sub: paidWords(row.paid ?? []) };
  }
}

/** The published notification for a stored row. */
export function renderNotification(row: NotificationRow, nowMs: number): SocialNotification {
  const presale: NotificationPresale | null =
    row.presale_id === null || row.sale_name === null
      ? null
      : { presale_id: row.presale_id, coin_type: row.sale_token, name: row.sale_name, symbol: row.sale_symbol ?? "", icon_url: row.sale_icon_url ?? "" };
  const actor: NotificationActor | null =
    row.kind === "follow" && row.callsign
      ? { callsign: row.callsign, display_name: row.display_name, avatar_url: row.avatar_url, verified: row.verified === true }
      : null;
  const { title, sub } = lines(row, nowMs);
  return {
    id: row.id,
    // The existing funded badge also represents a completed referral payout.
    kind: row.kind === "referral_paid" ? "funded" : row.kind,
    title,
    sub,
    occurred_at_ms: Number(row.occurred_at_ms),
    read: row.read,
    ...(row.launch_id && { coin: {
      coin_key: row.launch_id, coin_type: row.coin_type ?? undefined, name: row.coin_name || row.coin_symbol || "A coin",
      symbol: row.coin_symbol ?? "", icon_url: row.coin_icon_url ?? "",
    } }),
    href: row.launch_id ? `/coin/${row.launch_id}` : row.kind === "referral_paid" ? "/invites" : `/presale/${row.presale_id}`,
    presale,
    actor,
  };
}
