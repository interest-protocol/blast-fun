"use client";

import clsx from "clsx";
import type { FocusEvent, MouseEventHandler, ReactNode } from "react";

import { EmptyState } from "../../EmptyState.tsx";
import { HelmetMark, BoltIcon, DocIcon, PieIcon, UserIcon } from "../../Icons.tsx";
import { LockIcon } from "../../kit/icons.tsx";
import { HistoryIcon, SettingsIcon } from "../../kit/icons-overlay.tsx";
import { KitButton, KitButtonLink } from "../../kit/KitButton.tsx";
import { HOME_PATH, profilePath, type currentProfileTool } from "../../nav.ts";
import { MailIcon } from "./identity-actions.tsx";
import { recordArt } from "./pnl-art.ts";
import { ProfileCover } from "./ProfileCover.tsx";
import styles from "./ProfileBoard.module.css";

/** The shell can cover a focused control that the browser still considers in view. */
function revealFocus({ currentTarget, target }: FocusEvent<HTMLElement>) {
  if (!currentTarget.contains(target) || !target.matches(":focus-visible")) return;
  const { top, bottom } = target.getBoundingClientRect();
  const margin = getComputedStyle(target);
  const above = top < parseFloat(margin.scrollMarginBlockStart);
  if (above || bottom > window.innerHeight - parseFloat(margin.scrollMarginBlockEnd)) {
    target.scrollIntoView?.({ block: above ? "start" : "end", inline: "nearest" });
  }
}

const destinations = [
  ["Profile", null, UserIcon],
  ["History", "#history", HistoryIcon],
  ["Presales", "#presales", PieIcon],
  ["Theses", "#theses", DocIcon],
  ["Claims", "#claims", BoltIcon],
  ["Vesting", "#vesting", LockIcon],
  ["Invites", "#invites", MailIcon],
  ["Settings", "#settings", SettingsIcon],
] as const;

type MenuProps = Readonly<{
  callsign: string;
  current: ReturnType<typeof currentProfileTool>;
  onOpen?: MouseEventHandler<HTMLAnchorElement>;
  warm?: () => void;
}>;

/**
 * The grouped phone links keep the same deep links and browser history as the desktop menu.
 * Activity holds what the account did (History, Presales, Theses), Rewards what pays out (Claims,
 * Vesting, Invites); Settings opens on its own, as the account menus name it (Jose, 2026-12-17:
 * no tabs nested inside the profile).
 */
const ACTIVITY = ["#history", "#presales", "#theses"] as const;
const REWARDS = ["#claims", "#vesting", "#invites"] as const;
const within = (group: readonly string[], current: MenuProps["current"]) => current !== null && group.includes(current);

/** Which phone group the open page belongs to, and the page each group opens on. */
function phoneGroup(current: MenuProps["current"]) {
  if (within(ACTIVITY, current)) return { name: "Activity", hashes: ACTIVITY } as const;
  if (within(REWARDS, current)) return { name: "Rewards", hashes: REWARDS } as const;
  return current === "#settings" ? { name: "Settings", hashes: [] } as const : null;
}

export function ProfilePhoneMenu({ callsign, current, onOpen, warm }: MenuProps) {
  const group = phoneGroup(current);
  const here = (name: string) => group?.name === name ? "location" : undefined;
  const open = (name: string, first: string) => group?.name === name && current ? current : first;
  const links = destinations.filter(([, hash]) => hash !== null && (group?.hashes as readonly string[] | undefined)?.includes(hash));
  return <div className={styles.phoneMenu} data-second-bar="">
    <nav aria-label="Profile navigation">
      <KitButtonLink id="phone-profile" size="sm" variant="text" href={profilePath(callsign)} onClick={onOpen} aria-current={group ? undefined : "location"}>Profile</KitButtonLink>
      <KitButtonLink id="phone-activity" size="sm" variant="text" href={open("Activity", "#history")} onClick={onOpen} aria-current={here("Activity")}>Activity</KitButtonLink>
      <KitButtonLink id="phone-rewards" size="sm" variant="text" href={open("Rewards", "#claims")} onClick={onOpen} aria-current={here("Rewards")}>Rewards</KitButtonLink>
      <KitButtonLink id="phone-settings" size="sm" variant="text" href="#settings" onClick={onOpen} onPointerEnter={warm} onFocus={warm} aria-current={here("Settings")}>Settings</KitButtonLink>
    </nav>
    {links.length ? <nav aria-label={group?.name}>
      {links.map(([label, hash, Icon]) => <KitButtonLink key={label} id={"phone-" + label.toLowerCase()}
        size="sm" variant="text" href={hash ?? profilePath(callsign)} onClick={onOpen} icon={<Icon />}
        aria-current={current === hash ? "page" : undefined}>{label}</KitButtonLink>)}
    </nav> : null}
  </div>;
}

export function ProfileMenu({ callsign, current, onOpen, warm }: MenuProps) {
  return (
    <nav aria-label="Account" className={styles.doors}>
      {destinations.map(([label, hash, Icon]) => (
        <KitButtonLink
          key={label}
          id={"profile-link-" + label.toLowerCase()}
          aria-current={current === hash ? "page" : undefined}
          href={hash ?? profilePath(callsign)}
          onClick={onOpen}
          onPointerEnter={hash === "#settings" ? warm : undefined}
          onFocus={hash === "#settings" ? warm : undefined}
          icon={<Icon />}
          size="sm"
          variant="text"
        >{label}</KitButtonLink>
      ))}
    </nav>
  );
}

/** The shared Profile identity, account menu and active section. */
export function ProfileBoard({ identity, coverUrl, children, label, busy = false, phoneMenu }: Readonly<{
  children: ReactNode;
  identity: ReactNode;
  phoneMenu?: ReactNode;
  coverUrl?: string | null;
  label: string;
  /** The page is still resolving who is reading: its shapes are in place, its figures are not. */
  busy?: boolean;
}>) {
  return (
    <div className={styles.kit} data-kit="" data-profile-board="">
      <article inert={busy || undefined} aria-busy={busy || undefined} aria-label={label} className={styles.wrap} onFocusCapture={revealFocus}>
        {phoneMenu}
        {coverUrl ? <ProfileCover key={coverUrl} url={coverUrl} /> : null}
        {identity}
        <div className={styles.content}>{children}</div>
      </article>
    </div>
  );
}

/**
 * Who you are: the ball, the name with its mark, the handle, the thesis, where else to find you, the
 * counts, the row of actions, your own menu, then the wallets.
 */
export function ProfileIdentity({
  avatar, name, mark, handle, byline, links, tag, thesis, stats, actions, wallets, doors,
}: Readonly<{
  avatar: ReactNode;
  name: ReactNode;
  /** The verified check, when the account carries one. */
  mark?: ReactNode;
  /** An account's callsign, shown as `@handle`; a wallet page has none. */
  handle?: string;
  /** What stands in the handle's line on a page without one: a wallet's address and explorer link. */
  byline?: ReactNode;
  /** Where else to find them: X, and the other accounts they link. */
  links?: ReactNode;
  /** One pill beside the handle, where the account needs a word of its own ("Unverified"). */
  tag?: ReactNode;
  /** What they are trading and why, in their words. */
  thesis?: ReactNode;
  /** The counts row: followers, following, and what else is known. */
  stats?: ReactNode;
  /** Edit and Share (yours), or Follow and Share (someone else's). */
  actions?: ReactNode;
  /** The wallets behind this page, each with its PnL. */
  wallets?: ReactNode;
  /** Settings, Invites and Claims; yours alone. */
  doors?: ReactNode;
}>) {
  return (
    <section className={styles.identity} aria-labelledby="profile-name">
      <div className={styles.portrait}>{avatar}</div>
      <div className={styles.who}>
        <h1 className={styles.name} id="profile-name"><span>{name}</span>{mark}</h1>
        {handle !== undefined || byline || tag ? <div className={styles.handle}>{handle !== undefined ? <span>@{handle}</span> : null}{byline}{tag}</div> : null}
      </div>
      {thesis ? <div className={styles.thesis} dir="auto">{thesis}</div> : null}
      {links || stats ? <div className={styles.meta}>
        {links ? <div className={styles.links}>{links}</div> : null}
        {stats ? <div className={styles.stats}>{stats}</div> : null}
      </div> : null}
      {actions ? <div className={styles.acts}>{actions}</div> : null}
      {/* Your menu keeps its place while the wallets arrive under it. */}
      {doors}
      {wallets}
    </section>
  );
}

/**
 * The trading record: the PnL first and largest, its parts under it, and beside it what made it.
 * The frame keeps one height through loading, empty and full, so the tabs under it never move.
 */
export function ProfileRecord({
  label, title, amount, change, tone = null, second, status, note, controls, aside,
}: Readonly<{
  label: string;
  /** What the figure counts, on hover. */
  title?: string;
  /** The headline figure, already formatted ("+$18.40"), or a placeholder while it loads. */
  amount: ReactNode;
  /** The return in percent ("−4.3%"), beside the headline in its colour. */
  change?: ReactNode;
  tone?: "up" | "down" | null;
  /** Portfolio, realized and unrealized, under the headline. */
  second?: ReactNode;
  /** One sentence in the headline's place when there is no figure, saying why. */
  status?: ReactNode;
  /** One quiet line under the figures: a failed or late read, with its retry. */
  note?: ReactNode;
  /** The range switch and the shareable card. */
  controls?: ReactNode;
  /** The best trades, the daily line, or what is owed. */
  aside?: ReactNode;
}>) {
  return (
    <section className={styles.record} aria-label="Trading record">
      <div className={clsx(styles.recTop, "k-on-art")}>
        {/* Local vector artwork, with the text rendered separately for accessibility. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img alt="" className={styles.recordArt} src={recordArt} />
        <div className={styles.lab} title={title}>{label}</div>
        {controls ? <div className={styles.recControls}>{controls}</div> : null}
        <div className={styles.recText}>
          {amount != null ? <div className={styles.big} data-long={typeof amount === "string" && amount.length > 11 ? "" : undefined} data-tone={tone ?? undefined}>{amount}{change ? <span className={styles.change}>{change}</span> : null}</div> : null}
          {status && amount == null ? <p className={styles.recStatus} role="status">{status}</p> : null}
          {second ? <div className={styles.second}>{second}</div> : null}
          {note ? <p className={styles.recNote}>{note}</p> : null}
        </div>
        {aside ? <div className={styles.aside}>{aside}</div> : null}
      </div>
    </section>
  );
}

/** The coins that made the figure, best first, each with what it made. */
export function RecordBest({ trades, claim }: Readonly<{
  trades: readonly Readonly<{ key: string; symbol: ReactNode; mark: ReactNode; text: ReactNode; tone: "up" | "down" | null }>[];
  /** What is owed takes the last places, with its button. */
  claim?: ReactNode;
}>) {
  return <>
    {claim ? null : <span className={styles.bestTitle}>{trades.length ? "Best coins" : "No trades yet"}</span>}
    {trades.map(trade => <span className={styles.best} key={trade.key}>
      {trade.mark}<b>{trade.symbol}</b><span data-tone={trade.tone ?? undefined}>{trade.text}</span>
    </span>)}
    {claim}
  </>;
}

/** "Presale claims $32.00", then the action that takes it. */
export function ProfileClaimRow({ total, action }: Readonly<{ total: ReactNode; action: ReactNode }>) {
  return <div className={styles.claim}><span>Presale claims <b>{total}</b></span>{action}</div>;
}

export function EmptyActivity({ title, children }: Readonly<{ title: string; children?: ReactNode }>) {
  return <EmptyState role="status" icon={<HelmetMark />} title={title}
    action={<KitButtonLink href={HOME_PATH} size="sm">Explore coins</KitButtonLink>}>{children}</EmptyState>;
}

export function ActivityError({ title, retry, children }: Readonly<{ title: string; retry?: () => void; children?: ReactNode }>) {
  return <EmptyState role="alert" title={title}
    action={retry && <KitButton size="sm" onClick={retry}>Try again</KitButton>}>{children}</EmptyState>;
}

/** The list's own end: "Show more", or the small balances the board folds away. */
export function ProfileListEnd({ children, className }: Readonly<{ children: ReactNode; className?: string }>) {
  return <div className={clsx(styles.listEnd, className)}>{children}</div>;
}

/** Reserve space for an empty list only when the note stands in for the rows. */
export function ProfileListNote({ children, inline = false }: Readonly<{ children: ReactNode; inline?: boolean }>) {
  return <p className={clsx(styles.listNote, !inline && styles.emptyList)}>{children}</p>;
}
