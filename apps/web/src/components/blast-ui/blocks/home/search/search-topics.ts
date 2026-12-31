/** The panel's topics, in the board's order; Alt+1..4 picks them while the field has focus. */
export const SEARCH_TOPICS = ["all", "coins", "people", "posts"] as const;
export type SearchTopic = (typeof SEARCH_TOPICS)[number];
export const SEARCH_TOPIC_LABEL: Readonly<Record<SearchTopic, string>> = { all: "All", coins: "Coins", people: "People", posts: "Theses" };

/** The group of the coins and people opened last: it stands first, over the Hot cards. */
export const RECENT_GROUP = "recent";
/** How many options stand before the Hot cards. */
export const hotStart = (groups: readonly Readonly<{ id: string; rows: readonly unknown[] }>[]): number => groups.find((group) => group.id === RECENT_GROUP)?.rows.length ?? 0;
