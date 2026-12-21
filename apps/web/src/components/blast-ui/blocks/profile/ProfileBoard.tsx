"use client";

import clsx from "clsx";
import type { FocusEvent, MouseEventHandler, ReactNode } from "react";

import { EmptyState } from "../../EmptyState.tsx";
import { HelmetMark, BoltIcon, DocIcon, PieIcon, UserIcon } from "../../Icons.tsx";
import { LockIcon } from "../../kit/icons.tsx";
import { HistoryIcon, SettingsIcon } from "../../kit/icons-overlay.tsx";
import { KitButton, KitButtonLink } from "../../kit/KitButton.tsx";
import { BoardAction } from "../../kit/BoardAction.tsx";
import { HOME_PATH, profilePath, type currentProfileTool } from "../../nav.ts";
import { MailIcon } from "./identity-actions.tsx";
import { RouteLink as Link } from "../../NavigationLink.tsx";
import { Delta, type DeltaDir } from "../../kit/Delta.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { recordArt } from "./pnl-art.ts";
import { ProfileCover } from "./ProfileCover.tsx";
import { useBefore } from "../home/use-before.ts";
import type { DesktopPortfolioCoin } from "../home/desktop/DesktopPortfolio.tsx";
import { Tile } from "../../kit/Tile.tsx";
import { CopyName } from "../../kit/CopyName.tsx";
import { CoinVerifiedMark } from "../../CoinVerifiedMark.tsx";
import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { NO_VALUE, shortAddress } from "@blast/core/web/format.ts";
import styles from "./ProfileBoard.module.css";
import list from "./HistoryRow.module.css";

/** The shell can cover a focused control that the browser still considers in view. */
function revealFocus({ currentTarget, target }: FocusEvent<HTMLElement>) {
  if (!currentTarget.contains(target) || !(target.matches(":focus-visible") || target.classList.contains(styles.explain))) return;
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
  return <div className={styles.phoneMenu}>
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
 * Who you are: the ball, the name with its mark, the handle and X, the bio, the counts, and the
 * row of actions -- Edit and Share, then the quiet doors into Settings, Invites and Claims.
 */
export function ProfileIdentity({
  avatar, name, mark, handle, byline, x, tag, bio, stats, actions, doors,
}: Readonly<{
  avatar: ReactNode;
  name: ReactNode;
  /** The verified check, when the account carries one. */
  mark?: ReactNode;
  /** An account's callsign, shown as `@handle`; a wallet page has none. */
  handle?: string;
  /** What stands in the handle's line on a page without one: a wallet's address and explorer link. */
  byline?: ReactNode;
  /** The X link, when the account has one. */
  x?: ReactNode;
  /** One pill beside the handle, where the account needs a word of its own ("Unverified"). */
  tag?: ReactNode;
  bio?: string | null;
  /** The counts row: followers, following, and what else is known. */
  stats?: ReactNode;
  /** Edit and Share (yours), or Follow and Share (someone else's). */
  actions?: ReactNode;
  /** Settings, Invites and Claims; yours alone. */
  doors?: ReactNode;
}>) {
  return (
    <section className={styles.identity} aria-labelledby="profile-name">
      <div className={styles.portrait}>{avatar}</div>
      <div className={styles.who}>
        <h1 className={styles.name} id="profile-name"><span>{name}</span>{mark}</h1>
        {handle !== undefined || byline || x || tag ? <div className={styles.handle}>{handle !== undefined ? <span>@{handle}</span> : null}{byline}{x}{tag}</div> : null}
      </div>
      {bio ? <p className={styles.bio} dir="auto">{bio}</p> : null}
      {stats ? <div className={styles.stats}>{stats}</div> : null}
      {actions ? <div className={styles.acts}>{actions}</div> : null}
      {doors}
    </section>
  );
}

/**
 * Your record: the headline is the PnL, not the balance -- the balance is in the header two inches
 * above. Its label carries the scope as well as the period, so a figure that counts only part of
 * what you traded says so. Realized and unrealized sit under it, and a claim row shows only when
 * something is owed.
 */
export function ProfileRecord({
  label, scope, amount, change, tone = null, second, flag, status, note, claim, range, action, details,
}: Readonly<{
  label: string;
  /** A tap that says what the figure counts, beside the label. */
  scope?: ReactNode;
  /** The headline figure, already formatted ("+$18.40"), or a placeholder while it loads. */
  amount: ReactNode;
  /** The return in percent ("−4.3%"), beside the headline in its colour. */
  change?: ReactNode;
  tone?: "up" | "down" | null;
  /** Realized and unrealized, under the headline. */
  second?: ReactNode;
  /** A tappable badge under the figures: what the figure leaves out. */
  flag?: ReactNode;
  /** One sentence in the headline's place when the range has no figure, saying why. */
  status?: ReactNode;
  /** One quiet line: what the figure could not count. */
  note?: ReactNode;
  /** "To claim $32.00" and its one action; drawn only when there is something to claim. */
  claim?: ReactNode;
  details?: ReactNode;
  /** The range switch, once a ranged read exists. */
  range?: ReactNode;
  /** One quiet action beside the headline, such as the shareable PnL card. */
  action?: ReactNode;
}>) {
  return (
    <section className={styles.record} aria-label="Trading record">
      <div className={clsx(styles.recTop, "k-on-art")}>
        {/* Local vector artwork, with the text rendered separately for accessibility. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img alt="" className={styles.recordArt} src={recordArt} />
        <div className={styles.recText}>
          <div className={styles.lab}>{label}{scope}</div>
          {amount != null ? <div className={styles.big} data-tone={tone ?? undefined}>{amount}{change ? <span className={styles.change}>{change}</span> : null}</div> : null}
          {status && amount == null ? <p className={styles.recStatus} role="status">{status}</p> : null}
          {second ? <div className={styles.second}>{second}</div> : null}
          {flag ? <div className={styles.flag}>{flag}</div> : null}
        </div>
        {range ?? action}
      </div>
      {note ? <p className={styles.note}>{note}</p> : null}
      {claim}
      {details}
    </section>
  );
}

/** "To claim $32.00", then the action that takes it. */
export function ProfileClaimRow({ total, action }: Readonly<{ total: ReactNode; action: ReactNode }>) {
  return <div className={styles.claim}><span className={styles.claimSpace}>Presale claims <b>{total}</b></span>{action}</div>;
}

/** The sections row: the tab switch, and the list's own switch beside it. */
export function ProfileSections({ tabs, filter }: Readonly<{ tabs: ReactNode; filter?: ReactNode }>) {
  return <div className={styles.tabs}>{tabs}{filter}</div>;
}

/** A section's name where a page has one section and no tab row: the 20/650 header above a card. */
export function ProfileSectionTitle({ id, children }: Readonly<{ id: string; children: ReactNode }>) {
  return <h2 className={styles.sectionTitle} id={id}>{children}</h2>;
}

const SIGN: Readonly<Record<DeltaDir, string>> = { up: "+", down: "−", flat: "" };

/**
 * What the row says and what you paid for it. How much you hold goes on the desktop row; the phone
 * keeps what you paid, which is the figure the gain is measured from. Two elements, so CSS drops
 * one rather than the page building a different string per width.
 */
function RowName({ coin, holding, verified, onOpen }: Readonly<{ coin: DesktopPortfolioCoin; holding?: string | null; verified: boolean; onOpen?: () => void }>) {
  const paid = coin.value && coin.cost ? `Cost ${coin.cost}` : null;
  const body = (
    <>
      <b>{coin.symbol}{verified ? <>{"\u00a0"}<CoinVerifiedMark /></> : null}</b>
      {holding || paid ? (
        <span>
          {holding ? <span className={paid ? styles.hold : undefined}>{holding}{paid ? " · " : null}</span> : null}
          {paid}
        </span>
      ) : null}
    </>
  );
  // An owner's row opens the position; the sheet carries the coin page's link.
  if (onOpen) return <BoardAction aria-haspopup="dialog" className={clsx(styles.rowMain, styles.rowOpen)} onClick={onOpen} surface="positionRow">{body}</BoardAction>;
  return coin.href
    ? <Link className={styles.rowMain} href={coin.href} prefetch={false}>{body}</Link>
    : <span className={styles.rowMain}>{body}</span>;
}

/** A priced position can still have an unknown cost basis. */
function RowGain({ coin, opens }: Readonly<{ coin: DesktopPortfolioCoin; opens: boolean }>) {
  const { gain } = coin;
  const text = gain ? `${SIGN[gain.dir]}${gain.amount}${gain.pct ? ` · ${gain.pct}` : ""}` : null;
  const before = useBefore({ tick: gain?.tick, change: text === null ? null : { text }, marketCap: null });
  if (gain && text) return <Delta before={before.change} dir={gain.dir} digits flash text={text} tick={gain.tick ?? 0} />;
  // A row that opens keeps the gain's line, so every value sits at one height; the sheet says why.
  const missing = coin.gainMissing?.text ?? (opens && coin.gainMissing?.note ? NO_VALUE : null);
  return missing ? <span className={styles.none}>{missing}</span> : null;
}

function PositionValue({ coin, opens }: Readonly<{ coin: DesktopPortfolioCoin; opens: boolean }>) {
  const note = coin.gainMissing?.note;
  if (!note || opens) return <b>{coin.value}</b>;
  return <KitPopover>
    <KitPopoverTrigger aria-label={coin.value + ". Why is " + coin.symbol + " gain unavailable?"} className={styles.explain}>{coin.value}</KitPopoverTrigger>
    <KitPopoverNote>{note}</KitPopoverNote>
  </KitPopover>;
}

/** A coin type's package, shortened as an address: the ticker beside it already names the type. */
function packageOf(coinType: string) {
  const end = coinType.indexOf("::");
  const address = end < 0 ? coinType : coinType.slice(0, end);
  return address.length > 10 ? shortAddress(address) : address;
}

/**
 * One position, the board's row: the coin's mark, what it is and what you paid, what it is worth
 * with your gain under it, and Sell. The figures are the drawer's own, so they move with the
 * price stream rather than waiting for a read.
 */
export function ProfilePositionRow({ coin, action, holding, verified = false, coinType, onOpen }: Readonly<{
  coin: DesktopPortfolioCoin;
  /** Blast checked who is behind the coin: its check follows the ticker, as on every coin row. */
  verified?: boolean;
  /**
   * The coin's full type, so a copy of a ticker can be told apart: its short form under the row
   * copies the whole type. Core coins (SUI, USDC…) read by name alone, as in the Swap picker.
   */
  coinType?: string | null;
  /** Opens the position's sheet: the whole row presses, except its action. */
  onOpen?: () => void;
  /** Sell (yours), or the shared ⚡ buy on someone else's. */
  action?: ReactNode;
  /** How much you hold ("1.2M"); the phone drops it and keeps what you paid. */
  holding?: string | null;
}>) {
  const typed = coinType && !coreCoin(coinType) ? coinType : null;
  const name = <RowName coin={coin} holding={holding} onOpen={onOpen} verified={verified} />;
  return (
    <div className={clsx(list.row, styles.row)} data-opens={onOpen ? "" : undefined} data-typed={typed ? "" : undefined} data-slot="profile-position">
      <Tile decorative src={coin.logo} symbol={coin.symbol} tone={coin.tone} toneKey={coin.toneKey ?? coin.key} />
      {/* The address stacks under the name, so the mark, the figures and Sell centre on all three lines. */}
      {typed ? <span className={styles.rowStack}>
        {name}
        <span className={styles.rowType}><CopyName label="Copy full coin address" name={packageOf(typed)} value={typed} /></span>
      </span> : name}
      <span className={styles.fig}>
        {coin.value ? <><PositionValue coin={coin} opens={!!onOpen} /><RowGain coin={coin} opens={!!onOpen} /></> : onOpen ? <b className={styles.none}>{NO_VALUE}</b> : null}
      </span>
      {action ? <span className={styles.rowAct}>{action}</span> : null}
    </div>
  );
}

/** The list's column labels, over the same columns as its rows, so each figure says what it is once. */
export function ProfilePositionHead({ action = false }: Readonly<{ action?: boolean }>) {
  return <div className={clsx(list.group, list.presale)}>
    <h2>Coin</h2>
    <span className={styles.headFig}>Value · PnL{action && <span className={styles.rowAct} />}</span>
  </div>;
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
