/** The panel's topics, in the board's order; Alt+1..4 picks them while the field has focus. */
export const SEARCH_TOPICS = ["all", "coins", "people", "posts"] as const;
export type SearchTopic = (typeof SEARCH_TOPICS)[number];
export const SEARCH_TOPIC_LABEL: Readonly<Record<SearchTopic, string>> = { all: "All", coins: "Coins", people: "People", posts: "Theses" };
