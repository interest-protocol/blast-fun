"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import clsx from "clsx";
import { RouteLink as Link } from "../../../NavigationLink.tsx";
import type { ReactNode } from "react";

import { HelmetMark, MoonIcon, SunIcon } from "../../../Icons.tsx";
import { BellIcon, PlusIcon, SoundIcon } from "../../../kit/icons.tsx";
import { FeedbackIcon, ProfileIcon } from "../../../kit/icons-overlay.tsx";
import { AccountFace, type AccountFaceCard } from "../AccountFace.tsx";
import { useRailOpen } from "../../../use-rail-open.ts";
import { BlastModeBolt, SoundOffIcon } from "./desktop-icons.tsx";
import styles from "./DesktopRail.module.css";

type RailItemBase = Readonly<{
  id: string;
  /** One word: the name beside the icon in the open rail, and the accessible name ("Home", "Swap"). */
  label: string;
  /** A 24 px line icon; the rail draws it at 18 px. */
  icon: ReactNode;
  /** The action's keyboard shortcut ("S"). */
  hotkey?: string;
}>;

/** A place (`href`) or an action that opens a dialog (`onPress`, e.g. Swap). */
export type DesktopRailItem = RailItemBase & (Readonly<{ href: string }> | Readonly<{ onPress: () => void }>);

export type DesktopRailProps = Readonly<{
  /** Launch: the rail's one action, a quiet pill with a pink plus under the helmet. Null leaves it out. */
  launch: Readonly<{ href: string; hotkey?: string }> | null;
  /** The top group, in display order. */
  items: readonly DesktopRailItem[];
  /** The item for the current page: a grey tint, ink icon, `aria-current="page"`. */
  active?: string;
  /** The sound switch under the bell: one press turns it on or off. Left out, no switch. */
  sound?: Readonly<{ on: boolean; onToggle: () => void; hotkey?: string }>;
  /** Feedback: a page (`feedbackHref`) or a sheet this screen opens (`onFeedback`). */
  feedbackHref?: string;
  onFeedback?: () => void;
  /** Null leaves Blast mode out (no place to go yet). */
  blastMode: Readonly<{ href: string; hotkey?: string }> | null;
  /** The theme now showing, when the rail owns the toggle. */
  theme?: Readonly<{ current: "dark" | "light"; onToggle: () => void }>;
  notificationsHref: string;
  /** Signed in: the profile ball. Null leaves it out. */
  profileHref: string | null;
  /** Where the helmet at the top goes. */
  homeHref?: string;
  /** The reader's own picture; the person glyph stands in without one. */
  avatar?: string | null;
  avatarCard?: AccountFaceCard;
}>;

/**
 * Launch under the helmet, then the primary actions, with notifications and optional
 * utilities at the foot, on a flush 64 px strip that opens over the page to show each name
 * (`useRailOpen`, the shell rail's behaviour).
 */
export function DesktopRail({ launch, items, active, sound, feedbackHref, onFeedback, blastMode, theme, notificationsHref, profileHref, homeHref = "/", avatar, avatarCard }: DesktopRailProps) {
  const railOpen = useRailOpen();
  return (
    <div className={styles.slot}>
      <nav aria-label="Main" className={clsx("rail", styles.rail)} {...railOpen}>
        <Link aria-label="Blast home" className={clsx(kitSlots.press, styles.brand)} href={homeHref}>
          <HelmetMark className={styles.logo} />
          <Name>Blast</Name>
        </Link>
        {launch ? (
          // `data-header-launch` marks the Home board as painted (AppShell hands its header over on it).
          <Link aria-keyshortcuts={launch.hotkey} aria-label="Launch" className={clsx(kitSlots.navigation, styles.nav, styles.launch)} data-header-launch="" href={launch.href} prefetch>
            <PlusIcon />
            <Name>Launch</Name>
          </Link>
        ) : null}
        <div className={clsx("rail-navs", styles.navs)}>
          {items.map((item) => (
            <RailItem active={item.id === active} item={item} key={item.id} />
          ))}
        </div>
        <div className={clsx("rail-foot", styles.foot)}>
          {onFeedback ? (
            <BoardAction surface="navigation" aria-haspopup="dialog" aria-label="Send feedback" className={clsx(styles.nav, styles.muted)} onClick={onFeedback}>
              <FeedbackIcon />
              <Name>Send feedback</Name>
            </BoardAction>
          ) : feedbackHref ? (
            <Link aria-label="Send feedback" className={clsx(kitSlots.navigation, styles.nav, styles.muted)} href={feedbackHref}>
              <FeedbackIcon />
              <Name>Send feedback</Name>
            </Link>
          ) : null}
          {blastMode === null ? null : (
            <Link aria-keyshortcuts={blastMode.hotkey} aria-label="Blast mode" className={clsx(kitSlots.workspaceNavigation, styles.nav)} href={blastMode.href}>
              <BlastModeBolt className={styles.bolt} />
              <Name>Blast mode</Name>
            </Link>
          )}
          {theme ? (
            <BoardAction surface="navigation" aria-label={`Theme: ${theme.current}`} className={clsx(styles.nav, styles.muted)} onClick={theme.onToggle}>
              {/* kit.css shows the moon in dark and the sun in light. */}
              <MoonIcon className="th-moon" />
              <SunIcon className="th-sun" />
              <Name>Theme</Name>
            </BoardAction>
          ) : null}
          <Link aria-label="Notifications" className={clsx(kitSlots.navigation, styles.nav, styles.muted)} href={notificationsHref}>
            <BellIcon />
            <Name>Notifications</Name>
          </Link>
          <RailSound sound={sound} />
          {profileHref === null ? null : (
            <Link aria-label="Your profile" className={clsx(kitSlots.navigation, styles.nav)} href={profileHref}>
              <span aria-hidden="true" className={styles.ball}>
                <AccountFace card={avatarCard} size={28} src={avatar}><ProfileIcon /></AccountFace>
              </span>
              <Name>Your profile</Name>
            </Link>
          )}
        </div>
      </nav>
    </div>
  );
}

/** The visible label while the rail is open. The control supplies its own accessible name. */
function Name({ children }: Readonly<{ children: ReactNode }>) {
  return <span aria-hidden="true" className={styles.name}>{children}</span>;
}

function RailItem({ item, active }: Readonly<{ item: DesktopRailItem; active: boolean }>) {
  const className = clsx("nav press", styles.nav);
  const content = <>{item.icon}<Name>{item.label}</Name></>;
  return "href" in item ? (
    <Link aria-current={active ? "page" : undefined} aria-keyshortcuts={item.hotkey} aria-label={item.label} className={className} href={item.href}>
      {content}
    </Link>
  ) : (
    <BoardAction surface="navigation" aria-current={active ? "page" : undefined} aria-haspopup="dialog" aria-keyshortcuts={item.hotkey} aria-label={item.label} className={styles.nav} onClick={item.onPress}>
      {content}
    </BoardAction>
  );
}

function RailSound({ sound }: Readonly<{ sound: DesktopRailProps["sound"] }>) {
  if (!sound) return null;
  return (
    <BoardAction surface="navigation" aria-keyshortcuts={sound.hotkey} aria-label="Sound" aria-pressed={sound.on} className={clsx(styles.nav, styles.muted)} onClick={sound.onToggle}>
      {sound.on ? <SoundIcon /> : <SoundOffIcon />}
      <Name>{sound.on ? "Sound on" : "Sound off"}</Name>
    </BoardAction>
  );
}
