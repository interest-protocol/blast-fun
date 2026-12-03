"use client";

import { Button } from "@base-ui/react/button";
import { Menu } from "@base-ui/react/menu";
import clsx from "clsx";
import Link from "next/link";
import { Fragment, useId, useState, type ReactNode } from "react";

import { DotsIcon, MoonIcon, SunIcon } from "../../../Icons.tsx";
import { Glass } from "../../../kit/Glass.tsx";
import { BellIcon } from "../../../kit/icons.tsx";
import { FeedbackIcon, ProfileIcon } from "../../../kit/icons-overlay.tsx";
import { KitMenu, KitMenuLinkItem, KitMenuPopup, KitMenuSeparator, KitMenuTrigger } from "../../../kit/KitPopover.tsx";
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
  /** The top group, in order (Home, Swap, Search on the board). */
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
  /** The theme now showing; the button flips it. */
  theme: Readonly<{ current: "dark" | "light"; onToggle: () => void }>;
  notificationsHref: string;
  /** Signed in: the profile ball. Null leaves it out. */
  profileHref: string | null;
}>;

/**
 * The desktop rail: Home, Swap, Search and More on top; feedback, Blast mode, theme,
 * notifications and the profile ball at the foot. Each place shows its name, and its key when it
 * has one, in a tip on hover or keyboard focus.
 */
export function DesktopRail({ items, active, more, moreOpen, onMoreOpenChange, feedbackHref, onFeedback, blastMode, theme, notificationsHref, profileHref }: DesktopRailProps) {
  const [own, setOwn] = useState(false);
  const open = moreOpen ?? own;
  return (
    <Glass aria-label="Main" className={clsx("rail", styles.rail, open && "mm-on")} render={<nav />}>
      <div className={clsx("rail-navs", styles.navs)}>
        {items.map((item) => (
          <RailItem active={item.id === active} item={item} key={item.id} />
        ))}
        {more.length ? (
          <MoreMenu groups={more} open={open} onOpenChange={(next) => { setOwn(next); onMoreOpenChange?.(next); }} />
        ) : null}
      </div>
      <div className={clsx("rail-foot", styles.foot)}>
        <KitTooltip label="Send feedback">
          {onFeedback ? (
            <Button aria-haspopup="dialog" aria-label="Send feedback" className={clsx("nav press k-tip-host", styles.nav, styles.muted)} onClick={onFeedback}>
              <FeedbackIcon />
            </Button>
          ) : (
            <Link aria-label="Send feedback" className={clsx("nav press k-tip-host", styles.nav, styles.muted)} href={feedbackHref ?? "/"}>
              <FeedbackIcon />
            </Link>
          )}
        </KitTooltip>
        {blastMode === null ? null : (
          <KitTooltip hotkey={blastMode.hotkey} label="Blast mode">
            <Link aria-keyshortcuts={blastMode.hotkey} aria-label="Blast mode" className={clsx("nav press k-tip-host bm", styles.nav)} href={blastMode.href}>
              <BlastModeBolt className={styles.bolt} />
            </Link>
          </KitTooltip>
        )}
        <KitTooltip label="Theme">
          <Button aria-label={`Theme: ${theme.current}`} className={clsx("nav press k-tip-host", styles.nav, styles.muted)} onClick={theme.onToggle}>
            {/* kit.css shows the moon in dark and the sun in light. */}
            <MoonIcon className="th-moon" />
            <SunIcon className="th-sun" />
          </Button>
        </KitTooltip>
        <KitTooltip label="Notifications">
          <Link aria-label="Notifications" className={clsx("nav press k-tip-host", styles.nav, styles.muted)} href={notificationsHref}>
            <BellIcon />
          </Link>
        </KitTooltip>
        {profileHref === null ? null : (
          <KitTooltip label="Your profile">
            <Link aria-label="Your profile" className={clsx("nav press k-tip-host", styles.nav)} href={profileHref}>
              <span aria-hidden="true" className={styles.ball}>
                <ProfileIcon />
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
                row.external ? (
                  // The kit's link row takes no target or name; Base UI's carries both.
                  <Menu.LinkItem aria-label={`${row.label}, opens in a new tab`} className="mm-i" closeOnClick key={row.label}
                    render={<a href={row.href} rel="noopener noreferrer" target="_blank" />}>
                    {row.icon}
                    {row.label}
                    <ExternalArrow className="mm-end" />
                  </Menu.LinkItem>
                ) : (
                  <KitMenuLinkItem href={row.href} icon={row.icon} key={row.label}>{row.label}</KitMenuLinkItem>
                ),
              )}
            </Fragment>
          ))}
        </KitMenuPopup>
      </KitMenu>
    </div>
  );
}
