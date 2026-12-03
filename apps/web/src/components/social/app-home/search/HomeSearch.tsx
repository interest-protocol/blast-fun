"use client";

import { useEffect, useEffectEvent, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";

import { DesktopSearch } from "#web/components/blast-ui/blocks/home/desktop/DesktopSearch.tsx";
import { SEARCH_TOPICS, SearchPanel, searchOptionId, type SearchPanelRow, type SearchTopic } from "#web/components/blast-ui/blocks/home/search/index.ts";
import { moveHighlight } from "../../search/search-model.ts";
import type { HomeCoinView } from "../home-coin-view.ts";
import { panelRowIds, readPicks, rememberPick, topicKey } from "./search-panel-model.ts";
import { useHomeSearch } from "./use-home-search.ts";

export type HomeSearchProps = Readonly<{
  /** The key that jumps to the field ("/"); its chip sits in the field. */
  hotkey?: string;
  /** Home's coin views with live figures (every lane and Following). */
  coins: readonly HomeCoinView[];
  /** The page clock, for post ages. */
  nowMs: number;
  /** The Hotkeys panel's key and opener, for the footer's Hotkeys button. */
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

const noSubscribe = () => () => {};
const isMac = () => /Mac|iP/.test(navigator.platform || navigator.userAgent);

/** The field of the mounted panel, for `focusHomeSearch`. */
let mounted: string | null = null;

/** Focuses Home's search field, which opens the panel (the rail's Search). */
export function focusHomeSearch(): void {
  if (mounted) document.querySelector<HTMLInputElement>(`[aria-controls="${mounted}"]`)?.focus();
}

/** Whether Home's search panel is open: Home's own hotkeys stand down while it is. */
export function isHomeSearchOpen(): boolean {
  return typeof document !== "undefined" && document.querySelector('[data-home-search="open"]') !== null;
}

/**
 * Home's search: the board's field with its "/" chip and the panel under it (V60). Focus stays in
 * the field. Alt+1..4 picks All, Coins, People, Posts; ArrowUp and ArrowDown move the lit row,
 * Enter opens it, Escape and Tab close. Opening a coin or a person keeps it under Recent on this
 * device (`blast.srRecent`, five kept, three shown).
 */
export function HomeSearch({ hotkey = "/", coins, nowMs, helpKey, onHotkeys }: HomeSearchProps) {
  const listId = `sr-list-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const [raw, setRaw] = useState("");
  const [open, setOpen] = useState(false);
  const [topic, setTopic] = useState<SearchTopic>("all");
  // The lit row by its group and key, so a group that arrives late does not move the highlight to another result.
  const [litId, setLitId] = useState<string | null>(null);
  const [picks, setPicks] = useState<readonly SearchPanelRow[]>([]);
  const mac = useSyncExternalStore(noSubscribe, isMac, () => false);
  const { groups, loading, typed, settled } = useHomeSearch({ raw, open, topic, coins, picks, nowMs });
  // Enter pressed before the answer for the typed term is in: it opens the lit row once the answer lands, not the old term's row.
  const enterHeld = useRef(false);
  const rowIds = panelRowIds(groups);
  const count = rowIds.length;
  const lit = Math.max(litId === null ? 0 : rowIds.indexOf(litId), 0);
  const setActive = (index: number) => setLitId(rowIds[index] ?? null);
  const topicKeys = Object.fromEntries(SEARCH_TOPICS.map((value, n) => [value, `${mac ? "⌥" : "Alt "}${n + 1}`])) as Record<SearchTopic, string>;

  useEffect(() => {
    mounted = listId;
    return () => {
      if (mounted === listId) mounted = null;
    };
  }, [listId]);

  // As a press on the row: the link navigates and the row is remembered.
  const openLit = () => document.getElementById(searchOptionId(listId, lit))?.click();
  const openHeld = useEffectEvent(openLit);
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

  // The lit row stays in view.
  useEffect(() => {
    if (open) document.getElementById(searchOptionId(listId, lit))?.scrollIntoView?.({ block: "nearest" });
  }, [open, listId, lit]);

  const openChange = (next: boolean) => {
    if (next && !open) {
      setPicks(readPicks(storage()));
      setLitId(null);
    }
    setOpen(next);
  };
  const pickTopic = (next: SearchTopic) => {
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
    if (event.key === "Tab") {
      setOpen(false);
      return;
    }
    if (!open) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive(moveHighlight(lit, event.key, count));
      return;
    }
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (settled) openLit();
      else enterHeld.current = true;
    }
  };

  return (
    <DesktopSearch activeId={open && count ? searchOptionId(listId, lit) : undefined} hotkey={hotkey} listId={listId} open={open} query={raw}
      onKeyDown={onKeyDown} onOpenChange={openChange}
      onQueryChange={(text) => {
        setRaw(text);
        setLitId(null);
        enterHeld.current = false;
      }}>
      <SearchPanel active={lit} groups={groups} helpKey={helpKey} listId={listId} loading={loading} onActive={setActive} onHotkeys={onHotkeys}
        onTopic={pickTopic} topic={topic} topicKeys={topicKeys} typed={typed}
        onOpen={(row) => {
          setPicks((now) => rememberPick(storage(), now, row));
          setOpen(false);
        }} />
    </DesktopSearch>
  );
}
