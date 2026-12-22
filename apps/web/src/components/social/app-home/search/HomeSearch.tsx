"use client";

import { useEffect, useEffectEvent, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";

import { isEnterSubmit } from "#web/lib/ime-enter.ts";
import { DesktopSearch } from "#web/components/blast-ui/blocks/home/desktop/DesktopSearch.tsx";
import { SEARCH_TOPICS, SearchPanel, searchOptionId, type HotCoinCard, type SearchPanelRow, type SearchTopic } from "#web/components/blast-ui/blocks/home/search/index.ts";
import { moveHighlight } from "../../search/search-model.ts";
import type { HomeCoinView } from "../home-coin-view.ts";
import { panelRowIds, readPicks, rememberPick, topicKey } from "./search-panel-model.ts";
import { useHomeSearch } from "./use-home-search.ts";

export type HomeSearchProps = Readonly<{
  /** Rail and mobile launchers mount the same panel already open. */
  external?: { opener: HTMLElement | null; onClosed: () => void };
  /** The key that jumps to the field ("/"); its chip sits in the field. */
  hotkey?: string;
  /** Home's coin views with live figures (every lane and Trending). */
  coins: readonly HomeCoinView[];
  coinsPending?: boolean;
  /** The page clock, for post ages. */
  nowMs: number;
  /** The Hotkeys panel's key and opener, for the shortcut guide in Search. */
  helpKey?: string;
  onHotkeys?: () => void;
}>;

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** A hot card as the Recent list keeps it: the same row a Trending result would have left. */
const hotPick = (coin: HotCoinCard, href: string): SearchPanelRow => ({
  key: coin.key,
  href,
  face: { kind: "coin", symbol: coin.symbol, src: coin.logo, toneKey: coin.toneKey },
  name: coin.name,
  sub: coin.symbol,
  label: coin.label,
});

const noSubscribe = () => () => {};
const isMac = () => /Mac|iP/.test(navigator.platform || navigator.userAgent);

/** Home Search with keyboard navigation and locally remembered recent picks. */
export function HomeSearch({ external, hotkey = "/", coins, coinsPending, nowMs, helpKey, onHotkeys }: HomeSearchProps) {
  const listId = `sr-list-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const [raw, setRaw] = useState("");
  const [opened, setOpen] = useState<boolean>();
  const open = opened ?? !!external;
  const [topic, setTopic] = useState<SearchTopic>("all");
  // The lit row by its group and key, so a group that arrives late does not move the highlight to another result.
  const [litId, setLitId] = useState<string | null>(null);
  const [picks, setPicks] = useState<readonly SearchPanelRow[]>(() => external ? readPicks(storage()) : []);
  const mac = useSyncExternalStore(noSubscribe, isMac, () => false);
  const { groups, hot, loading, typed, settled, coinsFailed, error, retry } = useHomeSearch({ raw, open, topic, coins, picks, nowMs });
  // Enter pressed before the answer for the typed term is in: it opens the lit row once the answer lands, not the old term's row.
  const enterHeld = useRef(false);
  const helpRequested = useRef(false);
  // The Hot cards are the listbox's first options, so they lead the sequence the arrow keys walk.
  const rowIds = panelRowIds(groups, hot);
  const count = rowIds.length;
  const lit = Math.max(litId === null ? 0 : rowIds.indexOf(litId), 0);
  const setActive = (index: number) => setLitId(rowIds[index] ?? null);
  const topicKeys = Object.fromEntries(SEARCH_TOPICS.map((value, n) => [value, `${mac ? "⌥" : "Alt "}${n + 1}`])) as Record<SearchTopic, string>;

  // As a press on the row: the link navigates and the row is remembered.
  const openLit = () => document.getElementById(searchOptionId(listId, lit))?.click();
  const openHeld = useEffectEvent(() => {
    // A failed coins read can leave only a copy of the coin asked for, and the answer can push out the row the
    // trader had moved to. Either way they pick from what is shown.
    const picked = litId === null || rowIds.includes(litId);
    if (!coinsFailed && picked) openLit();
  });
  useEffect(() => {
    // A closed panel drops the held Enter: reopening later must not open a row on its own.
    if (!open) {
      enterHeld.current = false;
      return;
    }
    if (!settled || !enterHeld.current) return;
    enterHeld.current = false;
    openHeld();
  }, [settled, open]);

  const openChange = (next: boolean) => {
    if (next && !open) {
      setPicks(readPicks(storage()));
      setLitId(null);
    }
    setOpen(next);
  };
  const pickTopic = (next: SearchTopic) => {
    // A held Enter was for the topic it was pressed in.
    enterHeld.current = false;
    setTopic(next);
    setLitId(null);
    document.querySelector<HTMLInputElement>(`[aria-controls="${listId}"]`)?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const next = topicKey(event);
    if (next) {
      event.preventDefault();
      pickTopic(next);
      return;
    }
    if (!open) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive(moveHighlight(lit, event.key, count));
      return;
    }
    if (isEnterSubmit(event)) {
      event.preventDefault();
      // With nothing typed the rows on screen are the answer; a list that lands later must not take the press.
      if (settled || (!typed && count > 0)) openLit();
      else enterHeld.current = true;
    }
  };

  return (
    <DesktopSearch opener={external?.opener} activeId={open && count ? searchOptionId(listId, lit) : undefined} hotkey={hotkey} listId={listId} open={open} query={raw}
      onKeyDown={onKeyDown} onOpenChange={openChange}
      onOpenChangeComplete={(next) => {
        if (!next) external?.onClosed();
        if (next || !helpRequested.current) return;
        helpRequested.current = false;
        onHotkeys?.();
      }}
      onQueryChange={(text) => {
        setRaw(text);
        setLitId(null);
        enterHeld.current = false;
      }}>
      <SearchPanel error={error} onRetry={retry} active={lit} groups={groups} helpKey={helpKey} hot={hot} hotPending={coinsPending} listId={listId} loading={loading} onActive={setActive}
        onHotkeys={onHotkeys ? () => {
          helpRequested.current = true;
          setOpen(false);
        } : undefined}
        onClear={() => {
          enterHeld.current = false;
          setRaw("");
          pickTopic(topic);
        }}
        onTopic={pickTopic} topic={topic} topicKeys={topicKeys} typed={typed}
        onOpen={(row) => {
          setPicks((now) => rememberPick(storage(), now, row));
          setOpen(false);
        }}
        onOpenHot={(coin) => {
          // Search's cards always carry an href; a picker's do not, and nothing is remembered for those.
          const href = coin.href;
          if (href) setPicks((now) => rememberPick(storage(), now, hotPick(coin, href)));
          setOpen(false);
        }} />
    </DesktopSearch>
  );
}
