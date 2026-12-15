"use client";
import { BellIcon } from "#web/components/blast-ui/Icons.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";

import { useAppendedRowsReveal, type LoadMoreRows } from "#web/components/blast-ui/use-appended-rows-reveal.ts";
import { ContinueSetup } from "../SignInGate.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Glass } from "#web/components/blast-ui/kit/Glass.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";

import { DEX_VENUES, venueName } from "@blast/core/lib/format.ts";
import { ago } from "@blast/core/web/format.ts";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { profilePath } from "#web/components/blast-ui/nav.ts";
import { useId, type ReactNode } from "react";

import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { CoinArtwork } from "#web/components/blast-ui/CoinArtwork.tsx";
import type { SocialNotification } from "@blast/core/web/contracts/notifications.ts";

import styles from "./NotificationsView.module.css";

/**
 * The Notifications page (canonical UI §13). One glass list of rows, newest
 * first, under "Today" and "Earlier", and "Show older".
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
  clock: "M12 7v5l3 2",
  up: "M7 17 17 7M9 7h8v8",
  bolt: "M13 2 4 14h7l-1 8 9-12h-7l1-8Z",
} as const;

type BadgeTone = "ink" | "pink" | "info" | "warn" | "up";

/**
 * Each kind's status badge. The live kinds: a buy by somebody the reader
 * follows is the bolt Blast buys everywhere, a coin graduating and a call
 * going up are the price-up arrow. The presale kinds are no longer written
 * (V2 has no presales) and only reach here from rows still inside the
 * retention window.
 */
function kindBadge(notification: Pick<SocialNotification, "kind" | "title">): Readonly<{ glyph: keyof typeof BADGE_PATHS; tone: BadgeTone }> {
  switch (notification.kind) {
    case "follow":
      return { glyph: "bolt", tone: "pink" };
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

function CoinMark({ coin }: Readonly<{ coin: NonNullable<SocialNotification["coin"]> }>) {
  return <span aria-hidden="true" className={styles.mark}><CoinArtwork coinType={coin.coin_type} fallbackId={coin.coin_key} src={coin.icon_url} size={40} /></span>;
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
    return (
      <span className={styles.ico} data-badge-only={notification.coin === null || notification.coin === undefined ? "" : undefined}>
        {/*
          * A referral payout is about no coin, so it gets the badge alone.
          * Drawing `CoinArtwork` from the row's id instead would invent a
          * tile for a coin that is not in the row.
          */}
        {notification.coin ? <CoinMark coin={notification.coin} /> : null}
        <Badge notification={notification} />
      </span>
    );
  }
  return (
    <Link aria-label={actor.display_name ?? actor.callsign} className={styles.ico} data-face="" href={profilePath(actor.callsign)}>
      <AvatarBall name={actor.display_name ?? actor.callsign} src={actor.avatar_url} toneKey={actor.callsign} />
      <Badge notification={notification} />
    </Link>
  );
}

function Row({ notification, nowMs }: Readonly<{ notification: SocialNotification; nowMs: number }>) {
  const unread = !notification.read;
  return (
    <div
      className={styles.alert}
      data-row-id={notification.id}
      data-unread={unread ? "" : undefined}
      /* A row whose event says all there is to say stays one line rather than holding an empty one. */
      data-compact={notification.sub === "" ? "" : undefined}
    >
      <Face notification={notification} />
      <Link className={styles.t} href={notification.href}>
        <b>
          {unread ? <span className="sr">Unread: </span> : null}
          {notification.title}
        </b>
        {notification.sub === "" ? null : <span><NotificationSubtitle notification={notification} /></span>}
      </Link>
      <time className={styles.when} dateTime={new Date(notification.occurred_at_ms).toISOString()}>
        {ago(notification.occurred_at_ms, nowMs)}
      </time>
      <span aria-hidden="true" className={styles.dot} />
    </div>
  );
}

/** Loading (OA-13): rows hold their place. */
function SkeletonRows() {
  return <PendingPanel framed label="Loading notifications" />;
}

/** Today's rows and the earlier ones, by the viewer's calendar day; an empty group is left out. */
function notificationGroups(items: readonly SocialNotification[], nowMs: number) {
  const today = new Date(nowMs);
  today.setHours(0, 0, 0, 0);
  const start = today.getTime();
  return [
    { label: "Today", items: items.filter((item) => item.occurred_at_ms >= start) },
    { label: "Earlier", items: items.filter((item) => item.occurred_at_ms < start) },
  ].filter((group) => group.items.length > 0);
}

function NotificationGroup({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={styles.group}>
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
  nowMs: number;
  /** A next page exists. */
  hasMore?: boolean;
  loadingMore?: boolean;
  onMore?: LoadMoreRows;
  onRetry?: () => void;
  /** The sign-in control for a visitor (opens the sign-in sheet). */
  signIn?: ReactNode;
}>;

function NotificationList({ items, mode, nowMs }: Pick<NotificationsViewProps, "items" | "mode" | "nowMs">) {
  if (mode !== "list") return null;
  return (
    <Glass className={styles.list}>
      {notificationGroups(items, nowMs).map((group) => (
        <NotificationGroup key={group.label} label={group.label}>
          {group.items.map((notification) => (
            <Row key={notification.id} notification={notification} nowMs={nowMs} />
          ))}
        </NotificationGroup>
      ))}
    </Glass>
  );
}

export function NotificationsView(props: NotificationsViewProps) {
  const run = useShellActions();
  const { mode, items, nowMs } = props;
  const { listRef, more, requested } = useAppendedRowsReveal(items.map(item => item.id), props.onMore);
  return (
    <div ref={listRef} className={styles.page}>
      <PageHeader title="Notifications" />
      {props.creatorCaps}
      {props.unlocks}
      <NotificationList items={items} mode={mode} nowMs={nowMs} />
      {mode === "loading" ? <SkeletonRows /> : null}
      {mode === "list" && (props.hasMore || requested) ? (
        <OlderNotifications loading={props.loadingMore} hasMore={props.hasMore} onMore={more} />
      ) : null}
      {mode === "empty" && !props.creatorCaps && !props.unlocks ? (
        <EmptyState framed icon={<BellIcon />} title="No notifications yet"
          action={<KitButton onClick={() => run("openSearch", "people")} size="lg" variant="primary">Find traders</KitButton>}>
          Follow traders to hear about their buys.
        </EmptyState>
      ) : null}
      {mode === "error" ? (
        <EmptyState action={<KitButton onClick={props.onRetry} size="sm" variant="primary">Try again</KitButton>} framed role="alert" title={<>Your notifications couldn&rsquo;t load</>}>
          {props.errorMessage ?? diagnosticMessage("Check your connection, then try again.")}
        </EmptyState>
      ) : null}
      {mode === "visitor" ? <EmptyState icon={<BellIcon />} action={props.signIn} framed title="Sign in to see your notifications" /> : null}
      {mode === "no-account" ? <EmptyState icon={<BellIcon />} framed action={<ContinueSetup />} title="Finish setting up your account">Choose a callsign to unlock your notifications.</EmptyState> : null}
    </div>
  );
}

function OlderNotifications({ loading = false, hasMore, onMore }: Readonly<{ loading?: boolean; hasMore?: boolean; onMore: () => Promise<void> }>) {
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
