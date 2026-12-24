/** Home's dialog, its rail opener, and the ranked search and result models. */
export { HomeSearch, type HomeSearchProps } from "./HomeSearch.tsx";

/** Opens the visible Home dialog from the rail. */
export function openHomeSearch(): void {
  document.querySelector<HTMLButtonElement>("[data-home-search-trigger]")?.click();
}
