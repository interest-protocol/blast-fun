"use client";

import type { SocialTradeCoin } from "@blast/core/web/contracts/trades.ts";

import { KitButton } from "../../../kit/KitButton.tsx";
import { CoinVerifiedMark } from "../../../CoinVerifiedMark.tsx";
import { SearchIcon } from "#web/components/blast-ui/Icons.tsx";
import { verifiedText } from "#web/components/blast-ui/verified-text.ts";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { RouteLink as Link } from "../../../NavigationLink.tsx";
import { COIN_POST_QUANTUM_LABEL, CoinPostQuantumMark } from "../../../CoinPostQuantumMark.tsx";
import { useCallback, type MouseEvent } from "react";

import { AvatarBall, type AvatarTone } from "../../../kit/AvatarBall.tsx";
import { Delta, type Move } from "../../../kit/Delta.tsx";
import { KeyChip } from "../../../kit/KeyChip.tsx";
import { SegTabs } from "../../../kit/Seg.tsx";
import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import type { OpeningCoin } from "../../../opening-coin.ts";
import { HotCoins, type HotCoinCard } from "./HotCoins.tsx";
import styles from "./SearchPanel.module.css";
import { hotStart, RECENT_GROUP, SEARCH_TOPICS, SEARCH_TOPIC_LABEL, type SearchTopic } from "./search-topics.ts";

export type { SearchTopic } from "./search-topics.ts";

/** The coin a row opens; its one figure may be a price or a market cap, so the frame takes neither. */
function rowCoin({ face, name, text, kind, verified, verifiedCommunity }: SearchPanelRow): OpeningCoin | undefined {
  return face.kind === "coin" && !text ? { symbol: face.symbol, name, address: face.toneKey, logo: face.src ?? null, kind, verified, verifiedCommunity } : undefined;
}

/** A row's picture: a coin tile (its logo, else its letter) or a person's ball. */
export type SearchRowFace =
  | Readonly<{ kind: "coin"; symbol: string; src?: string | null; toneKey?: string; tone?: TileTone }>
  | Readonly<{ kind: "person"; name: string; src?: string | null; toneKey?: string; tone?: AvatarTone }>;

/** One result as the board draws it (`.sr-r`): picture, name over a muted line, then a coin's figures or a post's age. */
export type SearchPanelRow = Readonly<{
  /** Stable across reads (`c:<coin type>`, `p:<callsign>`, `q:<post id>`). */
  key: string;
  href: string;
  /** Only the exact wallet match prepares a full route. Other links keep Next's default. */
  prefetch?: true;
  face: SearchRowFace;
  name: string;
  sub: string;
  /** A thesis's own words, under its author; `sub` (what they did) then sits beside the name. */
  text?: string;
  /** Where a coin is in its life, when the row knows. */
  kind?: OpeningCoin["kind"];
  /** Blast checked the team (admin.blast.fun). */
  verified?: boolean;
  verifiedCommunity?: boolean;
  postQuantum?: string;
  /** The whole row read out ("Snowball, SNOW, market cap $52.1K, +8.1%"). */
  label: string;
  /** A coin's right column: its market cap (or price) and 24 h move, either may be missing. */
  figures?: Readonly<{ value: string; change: Move | null }>;
  /** A post's age ("2m"). */
  ago?: string;
  /** The coin as its Buy names it; left out where it cannot be bought. */
  trade?: SocialTradeCoin;
}>;

export type SearchPanelGroup = Readonly<{ id: string; title: string; rows: readonly SearchPanelRow[] }>;

export type SearchPanelProps = Readonly<{
  /** The listbox id the field's `aria-controls` names; option ids are `<listId>-o-<n>`. */
  listId: string;
  topic: SearchTopic;
  onTopic: (topic: SearchTopic) => void;
  /** Chip text per topic ("Alt 1", or "⌥1" on a Mac). */
  topicKeys: Readonly<Record<SearchTopic, string>>;
  groups: readonly SearchPanelGroup[];
  /** The lit row, counted across groups. */
  active: number;
  onActive: (index: number) => void;
  /** A row was opened (pointer or Enter): remember it and close. The link navigates on its own. */
  onOpen: (row: SearchPanelRow, event: MouseEvent<HTMLAnchorElement>) => void;
  /** Buy beside a coin was pressed: remember it, close, and open Swap on it. */
  onBuy?: (row: SearchPanelRow) => void;
  /** `typed`: a term is in the field (the list reads "Results", else "Suggestions"). */
  typed: boolean;
  onClear?: () => void;
  error?: string;
  onRetry?: () => void;
  /** Waiting for the first answer: placeholder rows hold the panel's height. */
  loading?: boolean;
  /** What is moving right now, shown as cards above the suggestions while nothing is typed. */
  hot?: readonly HotCoinCard[];
  hotPending?: boolean;
  /** The cards could not be read: how to ask again, and whether the server said to wait first. */
  hotRetry?: Readonly<{ waiting: boolean; run: () => void }>;
  /** A hot card was opened: remember it and close, as a result row does. */
  onOpenHot?: (coin: HotCoinCard, event: MouseEvent<HTMLAnchorElement>) => void;
  /** Opens Hotkeys, and its key on a page that hears it. */
  helpKey?: string;
  onHotkeys?: () => void;
}>;

function SearchFeedback({ topic, typed, onClear, onRetry, error }: Pick<SearchPanelProps, "topic" | "typed" | "onClear" | "onRetry" | "error">) {
  if (onRetry) return <EmptyState compact role="alert" title="Search couldn’t load"
    action={<KitButton onClick={onRetry} size="lg">Try again</KitButton>}>
    {error ? <DiagnosticCode generic="Search couldn’t load" message={error} /> : null}
  </EmptyState>;;
  const title = topic === "all" ? "No results found" : `No matching ${topic}`;
  return <EmptyState compact icon={<SearchIcon />} role="status" title={typed ? title : "Start a search"}
    action={typed && onClear ? <KitButton onClick={onClear} size="lg">Clear search</KitButton> : null}>
    {topic === "people" ? "Try a trader’s name or @handle." : topic === "posts" ? "Try a word from a thesis." : "Try a ticker or a name."}
  </EmptyState>;
}

/** What the button beside a coin does: a coin raising in its presale is joined. */
const buyWord = (coin: SocialTradeCoin) => coin.in_presale ? "Join" : "Buy";

/** The option id of row `index`, for `aria-activedescendant`. */
export const searchOptionId = (listId: string, index: number) => `${listId}-o-${index}`;

function searchStatus({ typed, topic, hot, hotPending, hotRetry, groups, loading }: Pick<SearchPanelProps, "typed" | "topic" | "hot" | "hotPending" | "hotRetry" | "groups" | "loading">) {
  // The cards are results too: a strip of them is never "nothing matched".
  const shownHot = typed ? [] : hot ?? [];
  const waitingForHot = hotPending && !typed && (topic === "all" || topic === "coins") && !shownHot.length;
  const none = !waitingForHot && !hotRetry && !loading && shownHot.length === 0 && groups.every((group) => group.rows.length === 0);
  return { shownHot, waitingForHot, none };
}

/**
 * The contents of Home's Search dialog: topic tabs, the grouped results as a listbox
 * (Recent, then Coins or the Hot cards, People and Posts), Buy beside every coin, the board's "Try a ticker or a name" when
 * nothing matched, and the key legend with the Shortcuts button. Focus stays in the field (a
 * combobox): the lit row is `aria-selected` and named by the field's `aria-activedescendant`.
 */
export function SearchPanel({ listId, topic, onTopic, topicKeys, groups, active, onActive, onOpen, onBuy, typed, onClear, onRetry, error, loading, hot, hotPending, hotRetry, onOpenHot, helpKey, onHotkeys }: SearchPanelProps) {
  const activeId = searchOptionId(listId, active);
  const scrollToOption = useCallback((node: HTMLAnchorElement | null) => {
    if (node?.id === activeId) node.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);
  const { shownHot, waitingForHot, none } = searchStatus({ typed, topic, hot, hotPending, hotRetry, groups, loading });
  // Recent stands first, and the Hot cards under it.
  const hotFrom = hotStart(groups);
  const activeHot = active >= hotFrom && active < hotFrom + shownHot.length ? active - hotFrom : -1;
  const groupOf = (group: SearchPanelGroup, from: number) => (
    <div aria-labelledby={`${listId}-${group.id}`} className="sr-g" key={group.id} role="group">
      <div className="sr-gh" id={`${listId}-${group.id}`}>{group.title}</div>
      {group.rows.map((row, at) => {
        const index = from + at;
        const option = (
          <Link destinationCoin={rowCoin(row)} aria-label={[row.label, verifiedText(row), row.postQuantum && COIN_POST_QUANTUM_LABEL].filter(Boolean).join(", ")} aria-selected={index === active} className={clsx(kitSlots.searchResult, row.text && styles.thesis)} href={row.href} id={searchOptionId(listId, index)}
            prefetch={group.id === "people" ? row.prefetch : undefined}
            key={`${group.id}:${row.key}`} ref={index === active ? scrollToOption : undefined} role="option" tabIndex={-1}
            onClick={(event) => onOpen(row, event)}
            onPointerMove={() => { if (index !== active) onActive(index); }}>
            <Face face={row.face} />
            <span className="sr-m"><b className={clsx("sr-n", styles.name)}><span className={styles.nameText}>{row.name}</span>{verifiedText(row) && <CoinVerifiedMark community={row.verifiedCommunity} size="sm" />}{row.postQuantum && <CoinPostQuantumMark decorative size="sm" />}{row.text ? <span className={clsx("sr-s", styles.did)}>{row.sub}</span> : null}</b>{row.text ? <span className={styles.text}>{row.text}</span> : <span className="sr-s">{row.sub}</span>}</span>
            {row.figures ? (
              <span className="sr-v num">
                <span>{row.figures.value}</span>
                {row.figures.change ? <Delta dir={row.figures.change.dir} period={row.figures.change.period} text={row.figures.change.text} /> : null}
              </span>
            ) : null}
            {row.ago ? <span className="sr-ago num">{row.ago}</span> : null}
          </Link>
        );
        // A coin keeps the room of its Buy when it has none, so the figures stay in one column.
        return onBuy && row.face.kind === "coin" && !row.text ? (
          <div className={styles.coin} key={`${group.id}:${row.key}`} onPointerMove={() => { if (index !== active) onActive(index); }} role="presentation">
            {option}
            {row.trade ? <KitButton aria-haspopup="dialog" aria-label={`${buyWord(row.trade)} ${row.sub}`} className={styles.buy} onClick={() => onBuy(row)} size="sm">{buyWord(row.trade)}</KitButton> : null}
          </div>
        ) : option;
      })}
    </div>
  );
  const filled = groups.filter((group) => group.rows.length);
  const recent = filled.find((group) => group.id === RECENT_GROUP);
  const others = filled.filter((group) => group.id !== RECENT_GROUP);
  const rest = others.map((group, at) => groupOf(group, others.slice(0, at).reduce((sum, before) => sum + before.rows.length, hotFrom + shownHot.length)));
  return (
    <div className={styles.panel}>
      <SegTabs hotkeyPlacement="below" tight aria-label="Topics" className={kitSlots.searchTabs} size="sm" value={topic} onValueChange={onTopic}
        items={SEARCH_TOPICS.map((value) => ({ value, label: SEARCH_TOPIC_LABEL[value], hotkey: topicKeys[value] }))} />
      {hotRetry ? <EmptyState row role="alert" title="Trending couldn’t load"
        action={<KitButton aria-disabled={hotRetry.waiting || undefined} onClick={hotRetry.run} size="sm">Try again</KitButton>} /> : null}
      <div aria-busy={loading || waitingForHot || undefined} aria-label={typed ? "Results" : "Suggestions"} className={clsx("sr-list", styles.results)} id={listId} role="listbox">
        {recent ? groupOf(recent, 0) : null}
        {shownHot.length || waitingForHot ? (
          <HotCoins loading={waitingForHot} coins={shownHot} onOpen={onOpenHot} option={{
            active: activeHot,
            headingId: `${listId}-hot`,
            idOf: (index) => searchOptionId(listId, hotFrom + index),
            onActive: (index) => onActive(hotFrom + index),
          }} />
        ) : null}
        {loading ? <Placeholder /> : rest}
      </div>
      {none ? <div className={styles.feedback}><SearchFeedback error={error} onClear={onClear} onRetry={onRetry} topic={topic} typed={typed} /></div> : null}
      <div className="sr-ft">
        <span aria-hidden="true"><KeyChip>↑↓</KeyChip>Move</span>
        <span aria-hidden="true"><KeyChip>↵</KeyChip>Open</span>
        {onBuy ? <span aria-hidden="true"><KeyChip>⇧↵</KeyChip>Buy</span> : null}
        <span aria-hidden="true"><KeyChip>Esc</KeyChip>Close</span>
        {onHotkeys ? (
          <BoardAction surface="searchShortcut" aria-keyshortcuts={helpKey} onClick={onHotkeys}>Hotkeys</BoardAction>
        ) : null}
      </div>
    </div>
  );
}

function Face({ face }: Readonly<{ face: SearchRowFace }>) {
  return face.kind === "coin"
    ? <Tile className={kitSlots.resultAvatar} decorative src={face.src} symbol={face.symbol} tone={face.tone} toneKey={face.toneKey} />
    : <AvatarBall decorative name={face.name} place="search" src={face.src} tone={face.tone} toneKey={face.toneKey} />;
}

/** Three rows' worth of quiet bars while the first answer is read, so the panel does not jump when it lands. */
function Placeholder() {
  return (
    <div aria-hidden="true" className="sr-g k-sk-visual">
      <div className="sr-gh">&nbsp;</div>
      {[0, 1, 2].map((row) => (
        <span className="sr-r" key={row}>
          <Tile className={kitSlots.resultAvatar} decorative symbol=" " tone="neutral" />
          <span className="sr-m"><b className={clsx("sr-n", styles.bar)} /><span className={clsx("sr-s", styles.bar, styles.short)} /></span>
        </span>
      ))}
    </div>
  );
}
