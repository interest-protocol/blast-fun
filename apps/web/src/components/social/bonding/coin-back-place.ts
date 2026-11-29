import { hasHomeViewSearch, HOME_DEFAULT_FEED, HOME_TABS, tabOf, viewSearchOf, viewStateOf, withTab } from "#web/components/social/coin-home/home-state.ts";

/** Where a coin page goes back to when it has no list to return to: its curve's board, Home's Graduated tab, or Home. */
export type BackPlace = "bonding" | "graduated" | "home";
export const BACK_PLACES: Readonly<Record<BackPlace, Readonly<{ href: string; label: string }>>> = {
  bonding: { href: "/bonding", label: "Bonding" },
  graduated: { href: `/${viewSearchOf(withTab(HOME_DEFAULT_FEED, "graduated"))}`, label: HOME_TABS.graduated.label },
  home: { href: "/", label: "Home" },
};

/** A pool coin graduated on Blast only when it is a V1 coin; a major or an ecosystem coin never had a Blast curve (the server's `isGraduated`). */
export const isGraduatedPoolCoin = (legacy: boolean, major: boolean): boolean => legacy && !major;
export const poolCoinBackPlace = (legacy: boolean, major: boolean): BackPlace => (isGraduatedPoolCoin(legacy, major) ? "graduated" : "home");

/** The place a list origin names: Home's tab when its link named one in the main feed, Home itself, or Bonding. */
export function originLabel(from: URL): string {
  if (from.pathname !== "/") return BACK_PLACES.bonding.label;
  if (!hasHomeViewSearch(from.searchParams)) return BACK_PLACES.home.label;
  const state = viewStateOf(from.searchParams);
  const tab = state.source === HOME_DEFAULT_FEED.source ? tabOf(state) : null;
  return tab ? HOME_TABS[tab].label : BACK_PLACES.home.label;
}
