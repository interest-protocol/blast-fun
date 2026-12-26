/** Markup without the generated pictures of coins that have no logo and people who have no photo: their letter is drawn, and hidden from assistive tech, so it is no word of the page. */
export const withoutCoinPictures = (html: string): string => html.replace(/<svg[^>]* data-(?:generated=""|avatar="generated"|fallback="generated")[\s\S]*?<\/svg>/g, " ");

/** What an element says: its text without what is hidden from assistive tech, such as the letter on a coin's generated picture. */
export function wordsOf(element: Element): string {
  const said = element.cloneNode(true) as Element;
  for (const hidden of said.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return said.textContent ?? "";
}
