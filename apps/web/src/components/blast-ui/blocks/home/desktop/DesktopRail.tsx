"use client";

import { Button } from "@base-ui/react/button";
import clsx from "clsx";
import { RouteLink as Link } from "../../../NavigationLink.tsx";
import { Fragment, useId, useState, type ReactNode } from "react";

import { DotsIcon, MoonIcon, SunIcon } from "../../../Icons.tsx";
import { Glass } from "../../../kit/Glass.tsx";
import { BellIcon } from "../../../kit/icons.tsx";
import { FeedbackIcon, ProfileIcon } from "../../../kit/icons-overlay.tsx";
import { KitMenu, KitMenuLinkItem, KitMenuPopup, KitMenuSeparator, KitMenuTrigger } from "../../../kit/KitPopover.tsx";
import { AccountFace, type AccountFaceCard } from "../AccountFace.tsx";
import { KitTooltip } from "../../../kit/KitTooltip.tsx";
import { BlastModeBolt, ExternalArrow } from "./desktop-icons.tsx";
import styles from "./DesktopRail.module.css";
import { useLandFocus } from "./land-focus.ts";

type RailItemBase = Readonly<{
  id: string;
  /** One word: the tip and the accessible name ("Home", "Swap"). */
  label: string;
  /** A 24 px line icon; the rail draws it at 20 px. */
  icon: ReactNode;
  /** The key chip in the tip ("S"). */
  hotkey?: string;
}>;

/** A place (`href`) or an action that opens a dialog (`onPress`, e.g. Swap). */
export type DesktopRailItem = RailItemBase & (Readonly<{ href: string }> | Readonly<{ onPress: () => void }>);

/** A row in the More menu; `external` opens in a new tab and says so. */
export type DesktopRailMoreItem = Readonly<{ label: string; href: string; icon: ReactNode; external?: boolean }>;

export type DesktopRailProps = Readonly<{
  /** The top group, in display order. */
  items: readonly DesktopRailItem[];
  /** The item for the current page: filled, pink icon, `aria-current="page"`. */
  active?: string;
  /** The More menu's groups, a line between each; empty hides More. */
  more: readonly (readonly DesktopRailMoreItem[])[];
  moreOpen?: boolean;
  onMoreOpenChange?: (open: boolean) => void;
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
  /** The reader's own picture; the person glyph stands in without one. */
  avatar?: string | null;
  avatarCard?: AccountFaceCard;
}>;

/**
 * Primary actions above, notifications and optional utilities below. Each action shows its
 * name and shortcut in a tip on hover or keyboard focus.
 */
export function DesktopRail({ items, active, more, moreOpen, onMoreOpenChange, feedbackHref, onFeedback, blastMode, theme, notificationsHref, profileHref, avatar, avatarCard }: DesktopRailProps) {
  const [own, setOwn] = useState(false);
  const open = moreOpen ?? own;
  return (
    <Glass aria-label="Main" className={clsx("rail", styles.rail, open && "mm-on")} render={<nav />} weight="thick">
      <div className={clsx("rail-navs", styles.navs)}>
        {items.map((item) => (
          <RailItem active={item.id === active} item={item} key={item.id} />
        ))}
        {more.length ? (
          <MoreMenu groups={more} open={open} onOpenChange={(next) => { setOwn(next); onMoreOpenChange?.(next); }} />
        ) : null}
      </div>
      <div className={clsx("rail-foot", styles.foot)}>
        {onFeedback ? (
          <KitTooltip label="Send feedback">
            <Button aria-haspopup="dialog" aria-label="Send feedback" className={clsx("nav press k-tip-host", styles.nav, styles.muted)} onClick={onFeedback}>
              <FeedbackIcon />
            </Button>
          </KitTooltip>
        ) : feedbackHref ? (
          <KitTooltip label="Send feedback">
            <Link aria-label="Send feedback" className={clsx("nav press k-tip-host", styles.nav, styles.muted)} href={feedbackHref}>
              <FeedbackIcon />
            </Link>
          </KitTooltip>
        ) : null}
        {blastMode === null ? null : (
          <KitTooltip hotkey={blastMode.hotkey} label="Blast mode">
            <Link aria-keyshortcuts={blastMode.hotkey} aria-label="Blast mode" className={clsx("nav press k-tip-host bm", styles.nav)} href={blastMode.href}>
              <BlastModeBolt className={styles.bolt} />
            </Link>
          </KitTooltip>
        )}
        {theme ? <KitTooltip label="Theme">
          <Button aria-label={`Theme: ${theme.current}`} className={clsx("nav press k-tip-host", styles.nav, styles.muted)} onClick={theme.onToggle}>
            {/* kit.css shows the moon in dark and the sun in light. */}
            <MoonIcon className="th-moon" />
            <SunIcon className="th-sun" />
          </Button>
        </KitTooltip> : null}
        <KitTooltip label="Notifications">
          <Link aria-label="Notifications" className={clsx("nav press k-tip-host", styles.nav, styles.muted)} href={notificationsHref}>
            <BellIcon />
          </Link>
        </KitTooltip>
        {profileHref === null ? null : (
          <KitTooltip label="Your profile">
            <Link aria-label="Your profile" className={clsx("nav press k-tip-host", styles.nav)} href={profileHref}>
              <span aria-hidden="true" className={styles.ball}>
                <AccountFace card={avatarCard} size={28} src={avatar}><ProfileIcon /></AccountFace>
              </span>
            </Link>
          </KitTooltip>
        )}
      </div>
    </Glass>
  );
}

function RailItem({ item, active }: Readonly<{ item: DesktopRailItem; active: boolean }>) {
  const className = clsx("nav press k-tip-host", styles.nav);
  return (
    <KitTooltip hotkey={item.hotkey} label={item.label}>
      {"href" in item ? (
        <Link aria-current={active ? "page" : undefined} aria-keyshortcuts={item.hotkey} aria-label={item.label} className={className} href={item.href}>
          {item.icon}
        </Link>
      ) : (
        <Button aria-current={active ? "page" : undefined} aria-haspopup="dialog" aria-keyshortcuts={item.hotkey} aria-label={item.label} className={className} onClick={item.onPress}>
          {item.icon}
        </Button>
      )}
    </KitTooltip>
  );
}

function MoreMenu({ groups, open, onOpenChange }: Readonly<{ groups: DesktopRailProps["more"]; open: boolean; onOpenChange: (open: boolean) => void }>) {
  const id = useId();
  // Ours: the board leaves focus on More; we land on the first row, as the account menu does.
  useLandFocus(open, id, ".mm-i");
  return (
    <div className={styles.host}>
      <KitMenu onOpenChange={onOpenChange} open={open}>
        <KitTooltip label="More">
          <KitMenuTrigger aria-label="More" className={clsx("nav press k-tip-host mm-host", styles.nav)}>
            <DotsIcon />
          </KitMenuTrigger>
        </KitTooltip>
        <KitMenuPopup aria-label="More" className="mm" id={id}>
          {groups.map((group, index) => (
            <Fragment key={group.map((row) => row.label).join()}>
              {index ? <KitMenuSeparator /> : null}
              {group.map((row) =>
                <KitMenuLinkItem aria-label={row.external ? `${row.label}, opens in a new tab` : undefined}
                  end={row.external ? <ExternalArrow className={styles.end} /> : undefined} href={row.href} icon={row.icon} key={row.label}
                  {...(row.external ? { target: "_blank" as const } : {})}>
                  {row.label}
                </KitMenuLinkItem>
              )}
            </Fragment>
          ))}
        </KitMenuPopup>
      </KitMenu>
    </div>
  );
}
