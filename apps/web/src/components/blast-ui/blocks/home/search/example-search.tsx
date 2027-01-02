"use client";

/* Example only: the board's search panel opened on Home's field, with the board's own first-frame rows. */
import { useState } from "react";

import { KitDefs } from "../../../kit/icons-coin.tsx";
import { DesktopSearch } from "../desktop/DesktopSearch.tsx";
import styles from "./example-search.module.css";
import { BOARD_HOT } from "./example-hot.ts";
import type { HotCoinCard } from "./HotCoins.tsx";
import { SearchPanel, searchOptionId, type SearchPanelGroup } from "./SearchPanel.tsx";
import { SEARCH_TOPICS, type SearchTopic } from "./search-topics.ts";

const coin = (name: string, symbol: string, tone: "violet" | "cyan" | "warn" | "neutral", value: string, change: string) => ({
  key: `c:${symbol}`, href: `#${symbol}`, face: { kind: "coin", symbol, tone } as const, name, sub: symbol,
  label: `${name}, ${symbol}, market cap ${value}, ${change}`,
  trade: { coin_type: `0x2::${symbol.toLowerCase()}::${symbol}`, symbol, name, decimals: 9, icon_url: null, usd_price: null, presale_id: null },
  figures: { value, change: { text: change, dir: change.startsWith("+") ? "up" : "down" } as const },
});
const person = (name: string, sub: string, tone: "cyan" | "warn" | "neutral") => ({
  key: `p:${name}`, href: `#${name}`, face: { kind: "person", name, tone } as const, name, sub, label: `${name}, ${sub}`,
});
const post = (who: string, title: string, text: string, ago: string, face: SearchPanelGroup["rows"][number]["face"]) => ({
  key: `q:${who}:${ago}`, href: "#post", face, name: who, sub: title, text, ago, label: `Thesis by ${who}, ${title}: ${text}, ${ago}`,
});

const SNOW = coin("Snowball", "SNOW", "violet", "$52.1K", "+8.1%");
const AUG = coin("August", "AUG", "warn", "$148K", "+3.8%");

/** The board's panel with nothing typed (V60 first frame). */
export const BOARD_GROUPS: readonly SearchPanelGroup[] = [
  { id: "recent", title: "Recent", rows: [SNOW, AUG] },
  { id: "coins", title: "Trending", rows: [SNOW, coin("Stone Cut", "STONE", "cyan", "$48.2K", "+12.4%"), AUG, coin("Paper Moon", "MOON", "neutral", "$9.4K", "−2.6%")] },
  { id: "people", title: "People", rows: [person("Stonecutter", "Bought $STONE", "cyan"), person("Kai", "Called $AUG 3.2×", "warn"), person("Juno", "Called $SNOW 4.3×", "neutral")] },
  { id: "posts", title: "Theses", rows: [
    post("Stonecutter", "Bought 12M $STONE", "Curve is nearly full and the maker has not sold one coin. Holding through graduation.", "2m", { kind: "person", name: "Stonecutter", tone: "cyan" }),
    post("Juno", "Sold 4M $STONE", "Took my stake out, the rest rides.", "12m", { kind: "person", name: "Juno", tone: "neutral" }),
    post("Kai", "Called $AUG", "August graduated clean. Holding for the next leg.", "18m", { kind: "person", name: "Kai", tone: "warn" }),
  ] },
];

const [, TRENDING, PEOPLE, POSTS] = BOARD_GROUPS;

/** The board's panel after typing "sto" (All). */
export const BOARD_TYPED: readonly SearchPanelGroup[] = [
  { id: "coins", title: "Coins", rows: [{ ...TRENDING!.rows[1]!, verifiedCommunity: true }] },
  { id: "people", title: "People", rows: [PEOPLE!.rows[0]!] },
  { id: "posts", title: "Theses", rows: POSTS!.rows.slice(0, 2) },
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
    rows: group.rows.filter((row) => `${row.name} ${row.sub} ${row.text ?? ""}`.toLowerCase().includes(term)),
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
        <SearchPanel active={active} groups={matches} helpKey="?" hot={hot} listId="sr-list" loading={loading} onActive={setActive} onBuy={() => setOpen(false)} onHotkeys={() => {}}
          onOpenHot={(_, event) => { event.preventDefault(); setOpen(false); }}
          onOpen={(_, event) => { event.preventDefault(); setOpen(false); }} onTopic={setTopic} topic={topic} topicKeys={KEYS} typed={text.trim() !== ""} />
      </DesktopSearch>
    </div>
  );
}
