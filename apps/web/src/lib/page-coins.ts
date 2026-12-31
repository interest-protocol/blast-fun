/**
 * The coin list inside the page: the server writes it into the HTML once (`PageCoins`), and the browser reads it at the
 * first coin it needs. No catalog code here, as every page loads this.
 */
export const PAGE_COINS_ID = "listed-coins";
/** The pictures that start blurred (`blast-ui/covered-pictures.ts`), beside it. */
export const PAGE_COVERED_ID = "covered-pictures";

let kept: string | undefined;

/** The list's JSON as it stands in this page, or `null`: a page that was built ahead (Terms, Privacy) has none. */
export function pageCoinsJson(): string | null {
  // Code may ask before the parser has reached the element, so only a list that was found is kept.
  return (kept ??= document.getElementById(PAGE_COINS_ID)?.textContent || undefined) ?? null;
}
