"use client";

/* Example only: the board's search panel opened on Home's field, with the board's own first-frame rows. */
import { useState } from "react";

import { DesktopSearch } from "../desktop/DesktopSearch.tsx";
import styles from "./example-search.module.css";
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

/** The board's panel after typing "sto" (All). */
export const BOARD_TYPED: readonly SearchPanelGroup[] = [
  { id: "coins", title: "Coins", rows: [TRENDING!.rows[1]!] },
  { id: "people", title: "People", rows: [PEOPLE!.rows[0]!] },
  { id: "posts", title: "Posts", rows: POSTS!.rows.slice(0, 2) },
];

const KEYS = Object.fromEntries(SEARCH_TOPICS.map((topic, n) => [topic, `Alt ${n + 1}`])) as Record<SearchTopic, string>;

export type SearchExampleProps = Readonly<{ query?: string; groups?: readonly SearchPanelGroup[]; loading?: boolean; topic?: SearchTopic }>;

/** The field and its open panel, every control live (topics, highlight). */
export function SearchExample({ query = "", groups = BOARD_GROUPS, loading, topic: start = "all" }: SearchExampleProps) {
  const [open, setOpen] = useState(true);
  const [text, setText] = useState(query);
  const [topic, setTopic] = useState<SearchTopic>(start);
  const [active, setActive] = useState(0);
  const term = text.trim().toLowerCase();
  const matches = term ? groups.map((group) => ({
    ...group,
    rows: group.rows.filter((row) => `${row.name} ${row.sub}`.toLowerCase().includes(term)),
  })) : groups;
  const changeQuery = (next: string) => {
    setText(next);
    setActive(0);
  };
  return (
    <div className={styles.stage}>
      <DesktopSearch activeId={searchOptionId("sr-list", active)} hotkey="/" listId="sr-list" onOpenChange={setOpen} onQueryChange={changeQuery} open={open} query={text}>
        <SearchPanel active={active} groups={matches} helpKey="?" listId="sr-list" loading={loading} onActive={setActive} onHotkeys={() => {}}
          onOpen={(_, event) => { event.preventDefault(); setOpen(false); }} onTopic={setTopic} topic={topic} topicKeys={KEYS} typed={text.trim() !== ""} />
      </DesktopSearch>
    </div>
  );
}
