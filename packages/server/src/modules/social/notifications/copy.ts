import { bxUsd, px, venueName } from "@blast/core/lib/format.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/modules/social/contracts/portfolio.ts";
import type { NotificationActor, NotificationCoin, NotificationKind, SocialNotification } from "@blast/core/modules/social/contracts/notifications.ts";

/**
 * A notification's words (canonical UI §13), built at read time from the
 * stored row (`data`: the figures as of the event) and the coin and account
 * as they are now. Pure: `nowMs` is the reader's clock.
 *
 * V2 has no presales, so the kinds here are the three a bonding coin
 * produces (Jose, 2026-12-11): a trader the reader follows buying, a curve
 * graduating, and a coin the reader called rising. The presale kinds are no
 * longer written and the reads no longer return them, so no words remain for
 * them. `referral_paid` is not about a coin at all and keeps its own line.
 */

export type NotificationRow = Readonly<{
  id: string;
  kind: NotificationKind | "referral_paid";
  /** The Blast launch the event happened on; also its page (`/coin/<launch_id>`). */
  launch_id: string | null;
  occurred_at_ms: string | number;
  data: Readonly<Record<string, unknown>>;
  read: boolean;
  /** The coin (`BLAST_LAUNCH_COINS`), null when no row names it. */
  coin_name: string | null;
  coin_symbol: string | null;
  coin_icon_url: string | null;
  coin_token: string | null;
  /** Where the coin trades once it graduated (`graduated` only). */
  venue: string | null;
  /** The followed account (`follow` only). */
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

/**
 * A trader the reader follows buying: the tape and ticker's grammar (R3-05),
 * in dollars at the buy's own time. Their why carries the second line when
 * they wrote one. Without a why the row has nothing true to add — the buy,
 * the coin and the time are already on it — so it stays one line rather than
 * inventing a figure the write did not record.
 */
function followLines(row: NotificationRow, name: string): NotificationLines {
  const usd = typeof row.data.usd === "string" && row.data.usd !== "" ? Number(row.data.usd) : null;
  const who = first(row.display_name, row.callsign);
  const title = usd !== null && Number.isFinite(usd) ? `${who} blasted ${bxUsd(usd)} into ${name}` : `${who} blasted into ${name}`;
  return { title, sub: row.why ? `“${row.why}”` : "" };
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

function lines(row: NotificationRow, nowMs: number): NotificationLines {
  const name = row.coin_name ?? "A coin";
  switch (row.kind) {
    case "follow": return followLines(row, name);
    case "graduated": return graduatedLines(row, name);
    case "call_up": return callUpLines(row, name, nowMs);
    case "referral_paid": return { title: "We contributed your share", sub: "" };
    // The presale kinds are no longer written and the reads leave them out.
    default: return { title: name, sub: "" };
  }
}

/** The published notification for a stored row. */
export function renderNotification(row: NotificationRow, nowMs: number): SocialNotification {
  const coin: NotificationCoin | null =
    row.launch_id === null || row.coin_name === null
      ? null
      : { coin_key: row.launch_id, coin_type: row.coin_token ?? undefined, name: row.coin_name, symbol: row.coin_symbol ?? "", icon_url: row.coin_icon_url ?? "" };
  const actor: NotificationActor | null =
    row.kind === "follow" && row.callsign
      ? { callsign: row.callsign, display_name: row.display_name, avatar_url: row.avatar_url, verified: row.x_handle !== null }
      : null;
  const { title, sub } = lines(row, nowMs);
  return {
    id: row.id,
    // The existing graduated badge also represents a completed referral payout.
    // A payout keeps `funded`, which draws a check in the info tone. Sending
    // `graduated` instead gave "We contributed your share" the up arrow a
    // risen coin gets, and no coin graduated.
    kind: row.kind === "referral_paid" ? "funded" : row.kind,
    title,
    sub,
    occurred_at_ms: Number(row.occurred_at_ms),
    read: row.read,
    // The reads return no row without a launch but a referral's, so the last
    // arm is unreachable; it is here because a dead `/coin/null` must not be
    // what a reader taps if that ever stops being true.
    href: row.kind === "referral_paid" ? "/invites" : row.launch_id === null ? "/" : `/coin/${row.launch_id}`,
    presale: null,
    coin,
    actor,
  };
}
