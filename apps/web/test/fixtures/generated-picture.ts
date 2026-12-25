/** Markup without the generated pictures of coins that have no logo: their letter is drawn, and hidden from assistive tech, so it is no word of the page. */
export const withoutCoinPictures = (html: string): string => html.replace(/<svg[^>]* data-(?:generated=""|fallback="generated")[\s\S]*?<\/svg>/g, " ");
