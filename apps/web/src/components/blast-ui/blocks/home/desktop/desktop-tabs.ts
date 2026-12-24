/** Home's three lists. The coins your traders bought are Trending's Following chip, not a tab. */
export type DesktopHomeTab = "launches" | "trending" | "posts";

export const DESKTOP_TAB_NAME: Readonly<Record<DesktopHomeTab, string>> = {
  launches: "Launches",
  trending: "Trending",
  posts: "Activity",
};

/** The board's starting order and shortcuts. */
export const DESKTOP_TAB_ORDER: readonly DesktopHomeTab[] = ["launches", "trending", "posts"];
export const DESKTOP_TAB_KEYS: Readonly<Record<DesktopHomeTab, string>> = { launches: "Q", trending: "W", posts: "E" };
