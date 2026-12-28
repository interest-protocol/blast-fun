"use client";

import clsx from "clsx";
import { useRef, useState, type ReactNode } from "react";
import { DataList, DataRow, ListDay, MissingRows, NoMatches } from "#web/components/blast-ui/DataList.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { BellIcon, BoltIcon, CloseIcon, SearchIcon } from "#web/components/blast-ui/Icons.tsx";
import { AvatarBall, AvatarStack } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { Chip } from "#web/components/blast-ui/kit/Chip.tsx";
import { FieldBox, FieldBoxInput } from "#web/components/blast-ui/kit/Field.tsx";
import { HoverTip } from "#web/components/blast-ui/kit/HoverTip.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { RetryButton } from "#web/components/blast-ui/kit/RetryButton.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { Tile, TileRing } from "#web/components/blast-ui/kit/Tile.tsx";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { MoreButton } from "#web/components/blast-ui/MoreRows.tsx";
import { LEADERBOARD_PATH, profilePath } from "#web/components/blast-ui/nav.ts";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { SkeletonBox, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { dayOf, PLACE_ROWS, SIGNAL_GROUPS, SIGNAL_KINDS, type personWeek, type SignalFace, type SignalGroup, type SignalKind, type SignalRow, type ToDo, worthText, type YouPlace } from "./signals-model.ts";
import styles from "./SignalsView.module.css";

const COLUMNS: Readonly<Partial<Record<SignalGroup, readonly [string, string]>>> = {
  buys: ["Coin", "Bought · Since"], sells: ["Coin", "Sold · Since"], bonding: ["Coin", "Bonded"], presales: ["Coin", "Time"],
};
const NONE: Readonly<Record<SignalGroup, string>> = {
  you: "Nothing here yet", buys: "No buys yet", sells: "No sells yet", bonding: "Nothing bonding yet", presales: "No presales yet", moves: "Nothing else yet",
};
/** Groups whose rows can be bought from the list. */
const BUYABLE: ReadonlySet<SignalGroup> = new Set(["buys", "bonding"]);
/** Groups that show how a coin stands now, which has no day. */
const NOW_GROUPS: ReadonlySet<SignalGroup> = new Set(["bonding", "presales"]);

export type SignalsSection = Readonly<{ group: SignalGroup; rows: readonly SignalRow[]; /** More of them stand behind "See all". */ more: boolean; /** Not seen before this visit. */ fresh: number }>;

export type SignalsViewProps = Readonly<{
  mode: "loading" | "visitor" | "no-account" | "error" | "ready";
  now: number;
  kind: SignalKind;
  onKind: (kind: SignalKind) => void;
  search: Readonly<{ value: string; onChange?: (text: string) => void; clear?: () => void }>;
  people: readonly SignalFace[];
  person: SignalFace | null;
  onPerson: (callsign: string | null) => void;
  week: ReturnType<typeof personWeek> | null;
  todo: readonly ToDo[];
  /** What all the claims are worth, "$67". */
  toClaim: string | null;
  /** Where the claims that did not fit are. */
  allClaims: string | null;
  sections: readonly SignalsSection[];
  /** The page opened before the reader's own money was read. You keeps its place: `loading`, then `kept` with what came, or `failed`. */
  you: YouPlace;
  onRetryYou: () => unknown;
  act: (todo: ToDo) => ReactNode;
  buy: (row: SignalRow) => ReactNode;
  /** Rows that arrived since the page opened. They wait here, so nothing on screen moves. */
  waiting: number;
  onShow: () => void;
  /** Whether older weeks can be read. */
  hasOlder: boolean;
  /** What brings more rows of the opened group, and what the last press looked for in vain. Null when that was all; `opening` while the page finds out. */
  older: Readonly<{ more?: () => unknown; reading?: "idle" | "busy" | "failed"; note?: string }> | "opening" | null;
  message?: string;
  onRetry: () => unknown;
  signIn?: ReactNode;
}>;

/** The one word that does it. A row's own size (36px, as Sell on a position); pink when it brings money in or buys. */
export function DoButton({ label, name, buy = false, claim = false, busy = false, done = false, onPress, onIntent, href }: Readonly<{
  label: string; /** The whole action, for assistive tech. */ name: string; buy?: boolean; /** Money to collect. */ claim?: boolean; busy?: boolean; done?: boolean; onPress?: () => void; onIntent?: () => void; href?: string;
}>) {
  if (href) return <KitButtonLink aria-label={name} className={styles.do} href={href} size="sm">{label}</KitButtonLink>;
  return <KitButton aria-disabled={busy || done || undefined} aria-label={name} className={styles.do} icon={buy ? <BoltIcon /> : undefined} loading={busy} loadingLabel={name}
    onClick={busy || done ? undefined : onPress} onPointerEnter={onIntent} size="sm" variant={!done && (buy || claim) ? "primary" : "default"}>{label}</KitButton>;
}

/** One press buys the reader's preset amount. */
export function BuyBolt({ label, tip, busy = false, short = false, onPress, onIntent }: Readonly<{
  label: string; tip: Readonly<{ say: string; hint?: string }>; busy?: boolean; /** The wallet cannot cover it: the press says so. */ short?: boolean; onPress?: () => void; onIntent?: () => void;
}>) {
  return <HoverTip {...tip}>
    <IconButton aria-label={label} busy={busy} className={styles.bolt} data-short={short || undefined} onClick={onPress} onPointerEnter={onIntent} size="lg" square tone="matte"><BoltIcon /></IconButton>
  </HoverTip>;
}

function Mark({ mark, ring, ringed }: Pick<SignalRow, "mark"> & Readonly<{ ring?: number | null; /** Every coin of the list stands in a ring's place, filled or not. */ ringed?: boolean }>) {
  if (mark.key === "invites") return <span aria-hidden="true" className={styles.invites}><BellIcon /></span>;
  const tile = { symbol: mark.symbol, src: mark.icon, toneKey: mark.coinType ?? mark.key };
  return ringed ? <TileRing {...tile} form="rich" progress={ring ?? null} /> : <Tile {...tile} decorative loading="lazy" />;
}

/** Two rows can share their words: "DCA done, FERRO". */
const spoken = ({ name, mark }: Pick<SignalRow, "name" | "mark">) => name === mark.symbol ? undefined : `${name}, ${mark.symbol}`;

function Row({ row, group, buy }: Readonly<{ row: SignalRow; group: SignalGroup; buy: SignalsViewProps["buy"] }>) {
  return <DataRow
    action={BUYABLE.has(group) ? buy(row) : undefined}
    href={row.href}
    isNew={row.isNew}
    label={spoken(row)}
    mark={<Mark mark={row.mark} ring={row.ring} ringed={group === "bonding"} />}
    name={row.name}
    note={row.note}
    noteTone={row.noteTone}
    sub={<><AvatarStack people={row.faces.map(({ callsign, name, src }) => ({ name, src, toneKey: callsign }))} />{row.sub}</>}
    tag={row.role ? { text: row.role, tone: group === "sells" ? "down" : null } : undefined}
    tone={row.tone}
    value={row.value}
  />;
}

function DoRow({ todo, act }: Readonly<{ todo: ToDo; act: SignalsViewProps["act"] }>) {
  const { mark, name, detail, change, href, isNew } = todo;
  const value = change ? change.text : worthText(todo);
  // Beside the button a phone has room for one line: the worth, or how much of it there is.
  const short = value ? <>{" · "}<b data-tone={change?.tone ?? undefined}>{value}</b></> : ` · ${detail}`;
  return <DataRow
    action={act(todo)}
    href={href}
    isNew={isNew}
    label={spoken(todo)}
    mark={<Mark mark={mark} />}
    name={name}
    sub={<><span className={styles.wide}>{mark.symbol} · {detail}</span><span className={styles.narrow}><span>{mark.symbol}</span><span>{short}</span></span></>}
    tone={change?.tone}
    value={<span className={styles.wide}>{value}</span>}
  />;
}

const keyOf = (row: Readonly<{ key: string }>) => row.key;

/** The new rows carry their own dots, so the count of them is only said aloud. */
function Heading({ title, fresh = 0, children }: Readonly<{ title: string; fresh?: number; children?: ReactNode }>) {
  return <div className={styles.heading}>
    <h2>{title}{fresh ? <span className="sr-only">{" "}{fresh} new</span> : null}</h2>
    {children}
  </div>;
}

function DoNow({ todo, toClaim, allClaims, act, pending = false }: Pick<SignalsViewProps, "todo" | "toClaim" | "allClaims" | "act"> & Readonly<{ pending?: boolean }>) {
  return <div data-group="do">
    <Heading title="Do now">
      {allClaims ? <KitButtonLink className={styles.all} href={allClaims} size="xs" variant="text">{toClaim ? <><b>{toClaim}</b> to claim</> : "All claims"} ›</KitButtonLink>
        : toClaim ? <span className={styles.sum}><b>{toClaim}</b> to claim</span> : null}
    </Heading>
    <DataList action="word" itemKey={keyOf} items={todo} label="Do now" pending={pending} row={item => <DoRow act={act} todo={item} />} short={PLACE_ROWS} />
  </div>;
}

/** A group without rows says so, and You says when its payouts and orders did not answer. */
function None({ group, you, onRetryYou }: Pick<SignalsViewProps, "you" | "onRetryYou"> & Readonly<{ group: SignalGroup }>) {
  if (group === "you" && you === "failed") return <EmptyState action={<RetryButton retry={onRetryYou} />} compact role="alert" title="Your payouts and orders could not load" />;
  return <EmptyState compact title={NONE[group]} />;
}

/** Under the rows of You that are there, when the rest did not answer. */
const missingOf = (you: YouPlace, retry: () => unknown) => you === "failed" ? <MissingRows retry={retry} text="Some payouts and orders could not load." /> : null;

function Group({ section, buy, onOpen, older = false, pending = false, kept, missing }: Readonly<{
  section: SignalsSection; buy: SignalsViewProps["buy"]; onOpen: (group: SignalGroup) => void; /** Older weeks can be read. */ older?: boolean; pending?: boolean;
  /** Its place stays when it has no rows, with this in it. */ kept?: ReactNode; /** Takes the place of its last row. */ missing?: ReactNode;
}>) {
  const { group, rows, more, fresh } = section;
  const title = SIGNAL_GROUPS[group];
  // New rows the page has no room for have no dot here, so the way to them counts them.
  const unseen = pending ? 0 : fresh - rows.filter(({ isNew }) => isNew).length;
  return <div data-group={group}>
    <Heading title={title} fresh={pending ? 0 : fresh}>
      {/* Moves has no place in the switch: this is the only way to its older weeks. */}
      {more || (group === "moves" && older) ? <KitButton aria-label={`${unseen > 0 ? `${unseen} more new, ` : ""}See all ${title.toLowerCase()}`} className={styles.all} onClick={() => onOpen(group)} size="xs" variant="text">{unseen > 0 ? <><b>{unseen} more new</b> · </> : null}See all ›</KitButton> : null}
    </Heading>
    <DataList action={BUYABLE.has(group)} columns={COLUMNS[group]} empty={kept} end={rows.length ? missing : undefined} itemKey={keyOf} items={rows} kept={kept !== undefined} label={title} pending={pending}
      row={row => <Row buy={buy} group={group} row={row} />} short={PLACE_ROWS} />
  </div>;
}

/** A press that found nothing says so in the button's place, or under it while there is more to look through. */
function Older({ more, reading, note }: Exclude<SignalsViewProps["older"], "opening" | null>) {
  return <div className={styles.older}>
    {more ? <MoreButton failed={reading === "failed"} loading={reading === "busy"} onMore={more} /> : null}
    {note ? <p role="status">{note}</p> : null}
  </div>;
}

/** One group, all of it, with its days. */
function Opened({ section, now, buy, older, empty, pending, missing }: Readonly<{ section: SignalsSection; now: number; buy: SignalsViewProps["buy"]; older: SignalsViewProps["older"]; empty: ReactNode; pending: boolean; missing: ReactNode }>) {
  const { group, rows } = section;
  // The first row of each day, by day.
  const days = new Map<string, string>();
  if (!NOW_GROUPS.has(group)) for (const { at, key } of rows) {
    const day = dayOf(at, now);
    if (!days.has(day)) days.set(day, key);
  }
  const rest = rows.length ? missing : null;
  const next = older === "opening" ? null : older;
  return <DataList action={BUYABLE.has(group)} columns={COLUMNS[group]} empty={empty} itemKey={keyOf} items={rows} label={SIGNAL_GROUPS[group]} pending={pending}
    end={rest || next ? <>{rest}{next ? <Older {...next} /> : null}</> : undefined}
    row={row => <>{days.get(dayOf(row.at, now)) === row.key ? <ListDay>{dayOf(row.at, now)}</ListDay> : null}<Row buy={buy} group={group} row={row} /></>} />;
}

function PersonWeek({ person, week }: Readonly<{ person: SignalFace; week: ReturnType<typeof personWeek> }>) {
  const { name, src, callsign } = person;
  return <section aria-label={`${name}, last 7 days`} className={clsx("k-card", styles.week)}>
    <AvatarBall decorative name={name} src={src} toneKey={callsign} />
    <div className={styles.who}><b>{name}</b><span>Last 7 days</span></div>
    <dl>
      <div><dt>Bought</dt><dd>{week.bought}</dd></div>
      <div><dt>Sold</dt><dd>{week.sold}</dd></div>
      <div><dt>Coins</dt><dd>{week.coins}</dd></div>
    </dl>
    <KitButtonLink href={profilePath(callsign)} size="lg">Profile</KitButtonLink>
  </section>;
}

function FindTraders() {
  return <KitButtonLink href={LEADERBOARD_PATH} variant="primary">Find traders</KitButtonLink>;
}

function Search({ value, onChange }: SignalsViewProps["search"]) {
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const shown = open || value !== "";
  return <>
    <IconButton aria-expanded={shown} aria-label="Search signals" className={styles.searchOpen} disabled={!onChange} onClick={() => { setOpen(true); requestAnimationFrame(() => field.current?.focus()); }} size="lg" square tone="matte"><SearchIcon /></IconButton>
    <div className={styles.search} data-open={shown || undefined}>
      <FieldBox className={toolbar.control} size="md">
        <SearchIcon />
        <FieldBoxInput aria-label="Search signals" placeholder="Search coins, people" readOnly={!onChange} ref={field} type="search" value={value}
          onChange={event => onChange?.(event.currentTarget.value)} />
      </FieldBox>
      <IconButton aria-label="Close search" className={styles.searchClose} onClick={() => { onChange?.(""); setOpen(false); }} size="lg"><CloseIcon /></IconButton>
    </div>
  </>;
}

/** Nothing at all yet: the board says so. */
const isEmpty = ({ kind, sections, todo, search, you }: SignalsViewProps) => (you === null || you === "kept") && kind === "all" && search.value.trim() === "" && !todo.length && !sections.some(({ rows }) => rows.length);

/** The people behind the signals. The row keeps its height while they load and when there is nobody yet. */
function People({ people, person, onPerson, pending }: Pick<SignalsViewProps, "people" | "person" | "onPerson"> & Readonly<{ pending: boolean }>) {
  if (pending) return <div aria-hidden="true" className={styles.people}>{["Trader", "Name", "Trader"].map((name, index) => <span className={styles.pendingPerson} key={index}><SkeletonBox round /><SkeletonText>{name}</SkeletonText></span>)}</div>;
  return <div aria-label="People you follow" className={styles.people} role="group">
    {people.map(({ callsign, name, src }) => <Chip className={styles.personPick} key={callsign} onClick={() => onPerson(person?.callsign === callsign ? null : callsign)} pressed={person?.callsign === callsign}>
      <AvatarBall decorative name={name} size="xs" src={src} toneKey={callsign} />{name}
    </Chip>)}
    {people.length ? null : <KitButtonLink href={LEADERBOARD_PATH} size="lg" variant="line">Find traders to follow</KitButtonLink>}
  </div>;
}

const PENDING: readonly SignalsSection[] = (["you", "buys", "sells"] as const).map(group => ({ group, rows: [], more: false, fresh: 0 }));

function Loading({ kind, ...props }: SignalsViewProps) {
  if (kind !== "all" && kind !== "you") return <DataList action={BUYABLE.has(kind)} columns={COLUMNS[kind]} itemKey={keyOf} items={[]} label={SIGNAL_GROUPS[kind]} pending row={() => null} />;
  return <div className={styles.board}>
    <DoNow act={props.act} allClaims={null} pending toClaim={null} todo={[]} />
    {PENDING.map(section => <Group buy={props.buy} key={section.group} onOpen={props.onKind} pending section={section} />)}
  </div>;
}

type BoardProps = SignalsViewProps & Readonly<{ onOpen: (group: SignalGroup) => void }>;

/** One kind, opened: You keeps what to do now over it. */
function OneKind({ group, sections, todo, search, now, buy, act, older, toClaim, allClaims, you, onRetryYou }: BoardProps & Readonly<{ group: SignalGroup }>) {
  const searching = search.value.trim() !== "";
  const section = sections.find(each => each.group === group) ?? { group, rows: [], more: false, fresh: 0 };
  const doing = group === "you" && todo.length > 0;
  const empty = searching ? <NoMatches onClear={search.clear} what="signals" /> : <None group={group} onRetryYou={onRetryYou} you={you} />;
  return <>
    {doing ? <div className={styles.opened}><DoNow act={act} allClaims={allClaims} toClaim={toClaim} todo={todo} /></div> : null}
    {group === "moves" ? <Heading title={SIGNAL_GROUPS.moves} /> : null}
    {doing && searching && !section.rows.length ? null : <Opened buy={buy} empty={empty} missing={group === "you" ? missingOf(you, onRetryYou) : null} now={now} older={older} pending={(group === "you" && you === "loading") || (older === "opening" && !section.rows.length)} section={section} />}
  </>;
}

function Board(props: BoardProps) {
  const { kind, sections, todo, search, hasOlder, buy, act, toClaim, allClaims, onOpen, you, onRetryYou } = props;
  if (kind !== "all") return <OneKind {...props} group={kind} />;
  const searching = search.value.trim() !== "";
  const empty = isEmpty(props);
  const placed = searching || empty ? null : you;
  const shown = sections.filter(({ group, rows }) => rows.length || (group === "you" && placed));
  const doing = todo.length > 0;
  const board = doing || shown.length ? <div className={styles.board}>
    {doing ? <DoNow act={act} allClaims={allClaims} toClaim={toClaim} todo={todo} /> : null}
    {shown.map(section => <Group buy={buy} kept={section.group === "you" && placed ? <None group="you" onRetryYou={onRetryYou} you={placed} /> : undefined} missing={section.group === "you" ? missingOf(placed, onRetryYou) : null} key={section.group} older={hasOlder} onOpen={onOpen} pending={section.group === "you" && placed === "loading"} section={section} />)}
  </div> : null;
  if (searching) return board ?? <div className="k-card"><NoMatches onClear={search.clear} what="signals" /></div>;
  return <>
    {board}
    {empty ? <EmptyState action={<FindTraders />} framed icon={<BellIcon />} title="No signals yet">Follow traders to see what they buy and sell, and what is about to bond.</EmptyState> : null}
  </>;
}

function Body(props: BoardProps) {
  switch (props.mode) {
    case "loading": return <Loading {...props} />;
    case "visitor": return <EmptyState action={props.signIn} framed icon={<BellIcon />} title="Sign in to see your signals">See what the traders you follow buy and sell, what is about to bond and what you can claim.</EmptyState>;
    case "no-account": return <EmptyState framed icon={<BellIcon />} title="Finish setting up your account to see your signals" />;
    case "error": return <EmptyState action={<RetryButton retry={props.onRetry} />} framed role="alert" title="Your signals could not load">{props.message}</EmptyState>;
    case "ready": return <Board {...props} />;
  }
}

/**
 * The page the bell opens (Jose, 2026-12-23): what to do now first, what happened to the reader's own money beside it,
 * then what the people they follow buy and sell, what is about to bond and which presales open. One row per coin,
 * one press for a group or a person, and nothing on screen moves until the reader asks for what is new.
 */
export function SignalsView(props: SignalsViewProps) {
  const { mode, kind, onKind, people, person, onPerson, week, waiting, onShow, search } = props;
  const filters = useRef<HTMLDivElement>(null);
  // An empty board has the page's one Find traders. Its older weeks can still be opened by kind.
  const empty = mode === "ready" && isEmpty(props);
  const filterable = mode === "loading" || (mode === "ready" && (!empty || props.hasOlder));
  /** The button pressed leaves with what it changed: the page starts at its top, and the keyboard goes on from the switch. */
  const restart = (change: () => void) => {
    change();
    window.scrollTo({ top: 0 });
    requestAnimationFrame(() => filters.current?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]')?.focus({ preventScroll: true }));
  };
  return <div className={styles.page}>
    <div className={styles.head}>
      <PageHeader title="Signals" actions={<>
        <span aria-live="polite" className={styles.show}>{waiting ? <KitButton onClick={() => restart(onShow)} size="lg" variant="line">Show {waiting} new</KitButton> : null}</span>
        {filterable ? <Search {...search} /> : null}
      </>} />
    </div>
    {filterable ? <div className={styles.filters} ref={filters}>
      <Seg aria-label="Signals shown" className={clsx(toolbar.control, styles.kinds)} fit items={SIGNAL_KINDS} onValueChange={onKind} tight touch value={kind} />
      {empty ? null : <People onPerson={onPerson} pending={mode === "loading"} people={people} person={person} />}
    </div> : null}
    {person && week ? <PersonWeek person={person} week={week} /> : null}
    <Body {...props} onOpen={group => restart(() => onKind(group))} />
  </div>;
}
