"use client";

/* Example only: the board's search panel opened on Home's field, with the board's own first-frame rows. */
import { useState } from "react";

import { KitDefs } from "../../../kit/icons-coin.tsx";
import { DesktopSearch } from "../desktop/DesktopSearch.tsx";
import styles from "./example-search.module.css";
import type { HotCoinCard } from "./HotCoins.tsx";
import { SEARCH_TOPICS, SearchPanel, searchOptionId, type SearchPanelGroup, type SearchTopic } from "./SearchPanel.tsx";

const coin = (name: string, symbol: string, tone: "violet" | "cyan" | "warn" | "neutral", value: string, change: string) => ({
  key: `c:${symbol}`, href: `#${symbol}`, face: { kind: "coin", symbol, tone } as const, name, sub: symbol,
  label: `${name}, ${symbol}, market cap ${value}, ${change}`,
  figures: { value, change: { text: change, dir: change.startsWith("+") ? "up" : "down" } as const },
});
const person = (name: string, sub: string, tone: "cyan" | "warn" | "neutral") => ({
  key: `p:${name}`, href: `#${name}`, face: { kind: "person", name, tone } as const, name, sub, label: `${name}, ${sub}`,
});
const post = (who: string, title: string, ago: string, face: SearchPanelGroup["rows"][number]["face"]) => ({
  key: `q:${who}:${ago}`, href: "#post", face, name: who, sub: title, ago, label: `Post by ${who}: ${title}, ${ago}`,
});

const SNOW = coin("Snowball", "SNOW", "violet", "$52.1K", "+8.1%");
const AUG = coin("August", "AUG", "warn", "$148K", "+3.8%");

/** The board's panel with nothing typed (V60 first frame). */
export const BOARD_GROUPS: readonly SearchPanelGroup[] = [
  { id: "recent", title: "Recent", rows: [SNOW, AUG] },
  { id: "coins", title: "Trending", rows: [SNOW, coin("Stone Cut", "STONE", "cyan", "$48.2K", "+12.4%"), AUG, coin("Paper Moon", "MOON", "neutral", "$9.4K", "−2.6%")] },
  { id: "people", title: "People", rows: [person("Stonecutter", "Bought $STONE", "cyan"), person("Kai", "Called $AUG 3.2×", "warn"), person("Juno", "Called $SNOW 4.3×", "neutral")] },
  { id: "posts", title: "Posts", rows: [
    post("Stonecutter", "Bought 12M $STONE", "2m", { kind: "person", name: "Stonecutter", tone: "cyan" }),
    post("Stone Cut", "The curve is 92% filled", "12m", { kind: "coin", symbol: "STONE", tone: "cyan" }),
    post("Kai", "Called August", "18m", { kind: "person", name: "Kai", tone: "warn" }),
  ] },
];

const [, TRENDING, PEOPLE, POSTS] = BOARD_GROUPS;

/** A line that rises, falls or barely moves, so the cards show all three colours. */
const line = (dir: "up" | "down" | "flat") => {
  const step = dir === "up" ? 1.6 : dir === "down" ? -1.4 : 0.05;
  return Array.from({ length: 24 }, (_, n) => 100 + step * n + Math.sin(n / 2) * 2.2);
};

/** The board's Hot strip with nothing typed: what is moving, card by card. */
export const BOARD_HOT: readonly HotCoinCard[] = [
  { key: "c:STONE", href: "#STONE", name: "Stone Cut", symbol: "STONE", tone: "cyan", value: "$48.2K", spark: line("up"), sparkTrend: "up", change: { text: "+12.4%", dir: "up" }, label: "Stone Cut, STONE, market cap $48.2K, +12.4%" },
  { key: "c:SNOW", href: "#SNOW", name: "Snowball", symbol: "SNOW", tone: "violet", value: "$52.1K", spark: line("up"), sparkTrend: "up", change: { text: "+8.1%", dir: "up" }, label: "Snowball, SNOW, market cap $52.1K, +8.1%" },
  { key: "c:AUG", href: "#AUG", name: "August", symbol: "AUG", tone: "warn", value: "$148K", spark: line("up"), sparkTrend: "up", change: { text: "+3.8%", dir: "up" }, label: "August, AUG, market cap $148K, +3.8%" },
  { key: "c:MOON", href: "#MOON", name: "Paper Moon", symbol: "MOON", tone: "neutral", value: "$9.4K", spark: line("down"), sparkTrend: "down", change: { text: "−2.6%", dir: "down" }, label: "Paper Moon, MOON, market cap $9.4K, −2.6%" },
  { key: "c:HUSH", href: "#HUSH", name: "Hush", symbol: "HUSH", tone: "neutral", value: "$1.1K", spark: line("flat"), sparkTrend: "flat", change: { text: "0.0%", dir: "flat" }, label: "Hush, HUSH, market cap $1.1K, 0.0%" },
  { key: "c:LONGNAME", href: "#LONG", name: "A very long coin name indeed", symbol: "LONGTICKER", tone: "violet", value: null, change: null, label: "A very long coin name indeed, LONGTICKER" },
];

/** The board's panel after typing "sto" (All). */
export const BOARD_TYPED: readonly SearchPanelGroup[] = [
  { id: "coins", title: "Coins", rows: [TRENDING!.rows[1]!] },
  { id: "people", title: "People", rows: [PEOPLE!.rows[0]!] },
  { id: "posts", title: "Posts", rows: POSTS!.rows.slice(0, 2) },
];

const KEYS = Object.fromEntries(SEARCH_TOPICS.map((topic, n) => [topic, `Alt ${n + 1}`])) as Record<SearchTopic, string>;

export type SearchExampleProps = Readonly<{ query?: string; groups?: readonly SearchPanelGroup[]; hot?: readonly HotCoinCard[]; loading?: boolean; topic?: SearchTopic }>;

/** The field and its open panel, every control live (topics, highlight). */
export function SearchExample({ query = "", groups = BOARD_GROUPS, hot = BOARD_HOT, loading, topic: start = "all" }: SearchExampleProps) {
  const [open, setOpen] = useState(true);
  const [text, setText] = useState(query);
  const [topic, setTopic] = useState<SearchTopic>(start);
  const [active, setActive] = useState(0);
  const term = text.trim().toLowerCase();
  // As the panel's model does: with nothing typed the Hot cards stand in for the Trending rows.
  const browsing = term === "" && hot.length > 0;
  const shown = browsing ? groups.filter((group) => group.id !== "coins") : groups;
  const matches = term ? shown.map((group) => ({
    ...group,
    rows: group.rows.filter((row) => `${row.name} ${row.sub}`.toLowerCase().includes(term)),
  })) : shown;
  const changeQuery = (next: string) => {
    setText(next);
    setActive(0);
  };
  return (
    <div className={styles.stage}>
      {/* The shared sparkline gradients a real screen mounts once (DesktopHome does), so the fixture fills its lines too. */}
      <KitDefs />
      <DesktopSearch activeId={searchOptionId("sr-list", active)} hotkey="/" listId="sr-list" onOpenChange={setOpen} onQueryChange={changeQuery} open={open} query={text}>
        <SearchPanel active={active} groups={matches} helpKey="?" hot={hot} listId="sr-list" loading={loading} onActive={setActive} onHotkeys={() => {}}
          onOpenHot={(_, event) => { event.preventDefault(); setOpen(false); }}
          onOpen={(_, event) => { event.preventDefault(); setOpen(false); }} onTopic={setTopic} topic={topic} topicKeys={KEYS} typed={text.trim() !== ""} />
      </DesktopSearch>
    </div>
  );
}
