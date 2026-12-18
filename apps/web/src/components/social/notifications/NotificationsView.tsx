"use client";
import { BellIcon } from "#web/components/blast-ui/Icons.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { SkeletonBox, SkeletonRows } from "#web/components/blast-ui/Skeleton.tsx";

import { useAppendedRowsReveal, type LoadMoreRows } from "#web/components/blast-ui/use-appended-rows-reveal.ts";
import { ContinueSetup } from "../SignInGate.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";

import { DEX_VENUES, venueName } from "@blast/core/lib/format.ts";
import { ago } from "@blast/core/web/format.ts";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { profilePath } from "#web/components/blast-ui/nav.ts";
import { useId, useState, type ReactNode } from "react";

import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { Tile } from "#web/components/blast-ui/kit/Tile.tsx";
import type { SocialNotification } from "@blast/core/web/contracts/notifications.ts";

import styles from "./NotificationsView.module.css";

/**
 * The Notifications page (canonical UI §13). One list of compact rows, newest
 * first within New, Last 7 days and optional older history.
 *
 * Notifications is notifications (Jose, 2026-12-11): the page carries no
 * Watchlist column. Claimable unlocks appear above the feed. Every row is something that
 * happened to a coin or to somebody the reader follows, so a row has two
 * targets and gives each its own link: the face goes to the person, and the
 * rest of the row goes to the coin, where the reader can act.
 *
 * The states the board does not draw (OA-13): loading, empty, error, signed
 * out and setting up.
 */

export type NotificationsMode = "list" | "loading" | "empty" | "error" | "visitor" | "no-account";

/** The board's badge glyphs: 11px, a 3px stroke in the ground colour. */
const BADGE_PATHS = {
  check: "m5 12.5 4.5 4.5L19 7.5",
  down: "M12 5v14M6 13l6 6 6-6",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
  up: "M7 17 17 7M9 7h8v8",
  sell: "M7 7l10 10M9 17h8V9",
  bolt: "M13 2 4 14h7l-1 8 9-12h-7l1-8Z",
} as const;

type BadgeTone = "down" | "ink" | "pink" | "info" | "warn" | "up";

/**
 * What a `follow` row says somebody did, read from the verb after who did it
 * (a first name or `@callsign`, "The dev" or "A wallet"). The server writes
 * the title, and the kind stays `follow` so older tabs keep parsing pages.
 */
const FOLLOW_VERB = /^(?:The dev|A wallet|Someone you follow|\S+) (sold|claimed|locked|airdropped|sent) /;

/** A `follow` row's badge: a sell is the sell arrow, coins leaving a lock or a wallet the claim arrow, a new lock the clock, else the bolt Blast buys everywhere. */
function followBadge(title: string): Readonly<{ glyph: keyof typeof BADGE_PATHS; tone: BadgeTone }> {
  switch (FOLLOW_VERB.exec(title)?.[1]) {
    case "sold":
      return { glyph: "sell", tone: "down" };
    case "claimed":
    case "airdropped":
    case "sent":
      return { glyph: "down", tone: "ink" };
    case "locked":
      return { glyph: "clock", tone: "info" };
    default:
      return { glyph: "bolt", tone: "pink" };
  }
}

/**
 * Each kind's status badge. The live kinds: what somebody or a coin the
 * reader follows did (`followBadge`), a coin graduating and a call going up
 * are the price-up arrow. A near-bond alert shares the clock with sale milestones.
 */
function kindBadge(notification: Pick<SocialNotification, "kind" | "title">): Readonly<{ glyph: keyof typeof BADGE_PATHS; tone: BadgeTone }> {
  switch (notification.kind) {
    case "follow":
      return followBadge(notification.title);
    case "graduated":
      return { glyph: "up", tone: "up" };
    case "call_up":
      return { glyph: "up", tone: "up" };
    case "claim":
      return { glyph: "down", tone: "ink" };
    case "fill":
      return { glyph: "clock", tone: "pink" };
    case "funded":
      return { glyph: "check", tone: "info" };
    case "soon":
      return { glyph: "clock", tone: /^Last hour\b/.test(notification.title) ? "pink" : "warn" };
    default:
      return { glyph: "clock", tone: "warn" };
  }
}

function Badge({ notification }: Readonly<{ notification: SocialNotification }>) {
  const { glyph, tone } = kindBadge(notification);
  return (
    <em className={styles.badge} data-tone={tone}>
      <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" viewBox="0 0 24 24">
        <path d={BADGE_PATHS[glyph]} />
      </svg>
    </em>
  );
}

/**
 * The venue a line ends on, as the reader sees its name (`Now trading on
 * Cetus`), or null. Every venue with a mark is recognized, not only the one
 * the first graduations happened to use.
 */
function trailingVenue(sub: string): string | null {
  for (const venue of DEX_VENUES) {
    const name = venueName(venue);
    if (sub.toLowerCase().endsWith(` on ${name.toLowerCase()}`)) return venue;
  }
  return null;
}

/**
 * A line that ends in where the coin trades carries that venue's mark. The
 * shared `DexIdentity` draws it, so a notification shows the same mark as the
 * coin page and keeps the venue's name as text for a reader who cannot see
 * the logo.
 */
function NotificationSubtitle({ notification }: Readonly<{ notification: SocialNotification }>) {
  const venue = trailingVenue(notification.sub);
  if (venue === null) return notification.sub;
  const head = notification.sub.slice(0, notification.sub.length - venueName(venue).length);
  return <>{head}<DexIdentity venue={venue} /></>;
}

/**
 * The face: the person who acted, linked to their profile, or the coin's
 * mark when nobody did. The person's link sits above the row's own stretched
 * link, so the two targets never nest.
 */
function Face({ notification }: Readonly<{ notification: SocialNotification }>) {
  const { actor } = notification;
  if (!actor) {
    const coin = notification.coin ?? notification.presale;
    return (
      <span className={styles.ico} data-badge-only={coin ? undefined : ""}>
        {coin && (
          <Tile
            className={styles.mark}
            decorative
            size="xs"
            src={coin.icon_url}
            symbol={coin.symbol || coin.name}
            toneKey={coin.coin_type ?? ("coin_key" in coin ? coin.coin_key : coin.presale_id)}
          />
        )}
        <Badge notification={notification} />
      </span>
    );
  }
  return (
    <Link aria-label={actor.display_name ?? actor.callsign} className={styles.ico} data-face="" href={profilePath(actor.callsign)}>
      <AvatarBall size="xs" name={actor.display_name ?? actor.callsign} src={actor.avatar_url} toneKey={actor.callsign} />
      <Badge notification={notification} />
    </Link>
  );
}

function Row({ notification, nowMs, isNew }: Readonly<{ notification: SocialNotification; nowMs: number; isNew: boolean }>) {
  const unread = !notification.read;
  return (
    <div
      className={styles.alert}
      data-row-id={notification.id}
      data-new={isNew ? "" : undefined}
      data-unread={unread ? "" : undefined}
      /* A row whose event says all there is to say stays one line rather than holding an empty one. */
      data-compact={notification.sub === "" ? "" : undefined}
    >
      <Face notification={notification} />
      <Link className={styles.t} href={notification.href}>
        <b>
          {unread ? <span className="sr-only">Unread: </span> : null}
          {notification.title}
        </b>
        {notification.sub === "" ? null : <span className={styles.detail}><NotificationSubtitle notification={notification} /></span>}
      </Link>
      <time className={styles.when} dateTime={new Date(notification.occurred_at_ms).toISOString()}>
        {ago(notification.occurred_at_ms, nowMs)}
      </time>
      {isNew ? <span aria-hidden="true" className={styles.dot} /> : null}
    </div>
  );
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function notificationGroups({ items, nowMs, newIds }: NotificationsViewProps) {
  const fresh: SocialNotification[] = [];
  const recent: SocialNotification[] = [];
  const older: SocialNotification[] = [];
  for (const item of items) {
    if (!item.read || newIds?.has(item.id)) fresh.push(item);
    else if (item.occurred_at_ms >= nowMs - WEEK_MS) recent.push(item);
    else older.push(item);
  }
  return { fresh, recent, older };
}

function NotificationGroup({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h2 className={styles.groupLabel} id={id}>{label}</h2>
      {children}
    </section>
  );
}

export type NotificationsViewProps = Readonly<{
  mode: NotificationsMode;
  creatorCaps?: ReactNode;
  unlocks?: ReactNode;
  errorMessage?: string;
  items: readonly SocialNotification[];
  newIds?: ReadonlySet<string>;
  nowMs: number;
  /** A next page exists. */
  hasMore?: boolean;
  loadingMore?: boolean;
  onMore?: LoadMoreRows;
  onRetry?: () => void;
  /** The sign-in control for a visitor (opens the sign-in sheet). */
  signIn?: ReactNode;
}>;

function NotificationList(props: NotificationsViewProps) {
  const { items, nowMs } = props;
  const { fresh, recent, older } = notificationGroups(props);
  const [expanded, setExpanded] = useState(false);
  const { listRef, more, requested } = useAppendedRowsReveal(items.map(item => item.id), props.onMore);
  const hidden = !expanded && !requested && older.length > 0;
  const groups = [
    { label: "New", rows: fresh, isNew: true },
    { label: "Last 7 days", rows: recent },
    { label: "Older", rows: hidden ? [] : older },
  ];
  return (
    <div ref={listRef}>
      {groups.map(({ label, rows, isNew = false }) => rows.length ? (
        <NotificationGroup key={label} label={label}>
          {rows.map(item => <Row key={item.id} notification={item} nowMs={nowMs} isNew={isNew} />)}
        </NotificationGroup>
      ) : null)}
      {hidden && !fresh.length && !recent.length && !props.creatorCaps && !props.unlocks ? (
        <p className={styles.groupLabel}>No activity in the last 7 days</p>
      ) : null}
      {(hidden || props.hasMore || requested || expanded) ? (
        <OlderNotifications loading={props.loadingMore} hasMore={hidden || props.hasMore} onMore={hidden ? () => setExpanded(true) : more} />
      ) : null}
    </div>
  );
}

export function NotificationsView(props: NotificationsViewProps) {
  const run = useShellActions();
  const { mode } = props;
  return (
    <div className={styles.page}>
      <PageHeader title="Notifications" />
      {props.creatorCaps}
      {props.unlocks}
      {mode === "list" ? <NotificationList {...props} /> : null}
      {mode === "loading" ? (
        <SkeletonRows count={3} label="Loading notifications" rowClassName={styles.alert}>
          <SkeletonBox className={styles.ico} round />
          <SkeletonBox className={styles.placeholder} />
        </SkeletonRows>
      ) : null}
      {mode === "empty" && !props.creatorCaps && !props.unlocks ? (
        <EmptyState compact icon={<BellIcon />} title="No notifications yet"
          action={<KitButton onClick={() => run("openSearch", "people")} size="lg" variant="primary">Find traders</KitButton>}>
          Follow traders to hear about their buys and sells.
        </EmptyState>
      ) : null}
      {mode === "error" ? (
        <EmptyState action={<KitButton onClick={props.onRetry} size="sm" variant="primary">Try again</KitButton>} compact role="alert" title={<>Your notifications couldn&rsquo;t load</>}>
          {props.errorMessage ?? diagnosticMessage("Check your connection, then try again.")}
        </EmptyState>
      ) : null}
      {mode === "visitor" ? <EmptyState icon={<BellIcon />} action={props.signIn} compact title="Sign in to see your notifications" /> : null}
      {mode === "no-account" ? <EmptyState icon={<BellIcon />} compact action={<ContinueSetup />} title="Finish setting up your account">Choose a callsign to unlock your notifications.</EmptyState> : null}
    </div>
  );
}

function OlderNotifications({ loading = false, hasMore, onMore }: Readonly<{ loading?: boolean; hasMore?: boolean; onMore: () => void }>) {
  return <div className={styles.more}>
    {/*
      * Loading or nothing left: the control stays focusable and says it is
      * unavailable. The visible words never change while a page is on its
      * way — a label that grows moves the button under the reader's finger —
      * so the pending state is the accessible name and KitButton's own busy
      * mark, not the text.
      */}
    <KitButton
      aria-disabled={!hasMore || loading || undefined}
      aria-label={loading ? "Loading older notifications" : undefined}
      onClick={() => { if (hasMore && !loading) void onMore(); }}
      size="sm"
      status={loading ? "busy" : "idle"}
      variant="line"
    >
      {hasMore ? "Show older" : "All notifications loaded"}
    </KitButton>
  </div>;
}
