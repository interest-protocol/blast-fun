"use client";

import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent } from "react";

import { isEnterSubmit } from "#web/lib/ime-enter.ts";
import { useHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { useHasCommandKey } from "#web/components/blast-ui/platform.ts";
import { DesktopSearch } from "#web/components/blast-ui/blocks/home/desktop/DesktopSearch.tsx";
import { SEARCH_TOPICS, SearchPanel, searchOptionId, type HotCoinCard, type SearchPanelRow, type SearchTopic } from "#web/components/blast-ui/blocks/home/search/index.ts";
import { openHomeSearch, useEarlySearch } from "../../search/open-search.ts";
import { moveHighlight } from "../../search/search-model.ts";
import { encodeTradeAction } from "../../coins/swap-model.ts";
import { namesTickerBetter, panelRowIds, readPicks, rememberPick, searchTerm, topicKey, type SearchHomeCoin } from "./search-panel-model.ts";
import { useHomeSearch } from "./use-home-search.ts";

export type HomeSearchProps = Readonly<{
  /** Rail and mobile launchers mount the same panel already open. */
  external?: { opener: HTMLElement | null; onClosed: () => void };
  /** The key that jumps to the field ("/"); its chip sits in the field. */
  hotkey?: string;
  /** Reads Home's coin views with live figures (every lane and Trending), asked only while the panel is open. */
  coins: () => readonly SearchHomeCoin[];
  /** The page clock, for post ages. */
  nowMs: number;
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
  kind: coin.kind,
  name: coin.name,
  sub: coin.symbol,
  label: coin.label,
  ...(coin.trade && { trade: coin.trade }),
});

/** Home Search with keyboard navigation and locally remembered recent picks. */
export function HomeSearch({ external, hotkey = "/", coins, nowMs }: HomeSearchProps) {
  // The account menu's own Hotkeys entry, so Search has it on every page and from every opening.
  const { onHotkeys, railKeys } = useHeaderExtras();
  const run = useShellActions();
  useEarlySearch("home", openHomeSearch);
  const listId = `sr-list-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const [raw, setRaw] = useState("");
  const [opened, setOpen] = useState<boolean>();
  const open = opened ?? !!external;
  const [topic, setTopic] = useState<SearchTopic>("all");
  // The lit row by its group and key, so a group that arrives late does not move the highlight to another result.
  const [litId, setLitId] = useState<string | null>(null);
  const [picks, setPicks] = useState<readonly SearchPanelRow[]>(() => external ? readPicks(storage()) : []);
  const mac = useHasCommandKey();
  const { groups, hot, hotPending, hotRetry, loading, typed, settled, coinsFailed, error, retry } = useHomeSearch({ raw, open, topic, coins, picks, nowMs });
  // Enter pressed before the answer for the typed term is in: the row that was lit opens once the answer lands (null:
  // none was on screen yet, so the top one), not the old term's row and not one the pointer crosses meanwhile.
  // `chosen`: the trader had moved to it.
  const enterHeld = useRef<Readonly<{ rowId: string | null; chosen: boolean }>>(undefined);
  const helpRequested = useRef(false);
  // Recent, the Hot cards, then the rest: the sequence the arrow keys walk.
  const rowIds = panelRowIds(groups, hot);
  const count = rowIds.length;
  const lit = Math.max(litId === null ? 0 : rowIds.indexOf(litId), 0);
  const setActive = (index: number) => setLitId(rowIds[index] ?? null);
  const topicKeys = Object.fromEntries(SEARCH_TOPICS.map((value, n) => [value, `${mac ? "⌥" : "Alt "}${n + 1}`])) as Record<SearchTopic, string>;

  // As a press on the row: the link navigates and the row is remembered.
  const openRow = (index: number) => document.getElementById(searchOptionId(listId, index))?.click();
  /** Swap, opened on the coin: the page's own window, or the shell's until Home has loaded. */
  const buy = (row: SearchPanelRow) => {
    if (!row.trade) return;
    setPicks((now) => rememberPick(storage(), now, row));
    setOpen(false);
    const action = encodeTradeAction({ side: "buy", coin: row.trade });
    if (!run("openSwapBuy", action)) run("openEarlySwap", action);
  };
  const buyLit = () => {
    // A coin that came before the answer may be a copy of the one asked for.
    if (typed && !settled) return;
    const row = groups.flatMap((group) => group.rows.map((one) => [`${group.id}/${one.key}`, one] as const)).find(([id]) => id === rowIds[lit])?.[1];
    if (row) buy(row);
  };
  const openHeld = useEffectEvent(({ rowId, chosen }: NonNullable<typeof enterHeld.current>) => {
    // A failed coins read can leave only a copy of the coin asked for: they pick from what is shown.
    if (coinsFailed) return;
    const found = groups.find((group) => group.id === "coins")?.rows ?? [];
    const pressed = found.find((row) => `coins/${row.key}` === rowId);
    if (!chosen && pressed && namesTickerBetter(found, pressed, searchTerm(raw))) return;
    const index = rowId === null ? 0 : rowIds.indexOf(rowId);
    if (index >= 0) openRow(index);
  });
  useEffect(() => {
    // A closed panel drops the held Enter: reopening later must not open a row on its own.
    if (!open) {
      enterHeld.current = undefined;
      return;
    }
    if (!settled || !enterHeld.current) return;
    const held = enterHeld.current;
    enterHeld.current = undefined;
    openHeld(held);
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
    enterHeld.current = undefined;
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
      // A key held down repeats; only the press itself chose a row.
      if (event.repeat) return;
      if (event.shiftKey) {
        buyLit();
        return;
      }
      // With nothing typed the rows on screen are the answer; a list that lands later must not take the press.
      if (settled || (!typed && count > 0)) openRow(lit);
      else enterHeld.current = { rowId: rowIds[lit] ?? null, chosen: litId !== null };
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
        enterHeld.current = undefined;
      }}>
      <SearchPanel error={error} onRetry={retry} active={lit} groups={groups} helpKey={railKeys?.help} hot={hot} hotPending={hotPending} hotRetry={hotRetry} listId={listId} loading={loading} onActive={setActive}
        onHotkeys={onHotkeys ? () => {
          helpRequested.current = true;
          setOpen(false);
        } : undefined}
        onClear={() => {
          enterHeld.current = undefined;
          setRaw("");
          pickTopic(topic);
        }}
        onBuy={buy} onTopic={pickTopic} topic={topic} topicKeys={topicKeys} typed={typed}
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
