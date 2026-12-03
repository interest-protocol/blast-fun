/**
 * Home's search (desktop, the board's `hm-srch` field and `sr-pop` panel).
 *
 * Mount: in DesktopHome's DesktopTabs `search` slot, in place of the bare DesktopSearch,
 *   <HomeSearch hotkey={keys.actions.search} coins={homeCoinViews} nowMs={nowMs}
 *     helpKey={keys.actions.help} onHotkeys={openHotkeys} />
 * Open: the "/" hotkey or a click focuses the field and opens the panel; the rail's Search calls
 *   `focusHomeSearch()`. While the panel is open `isHomeSearchOpen()` is true: Home's tab and action
 *   keys stand down (add it to the screen's quiet check). Alt+1..4 switch the panel's topics.
 * Phone: the phone board has no search panel; the phone keeps the app's search sheet.
 */
export { focusHomeSearch, HomeSearch, isHomeSearchOpen, type HomeSearchProps } from "./HomeSearch.tsx";
