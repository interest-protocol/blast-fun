import { GlobeIcon, XLogo } from "../../Icons";
import styles from "./CoinLinks.module.css";

export type CoinLinkSet = Readonly<{ x: string | null; telegram: string | null; website: string | null }>;

/** Telegram's paper plane as a light line, sized with the row's other link glyphs. */
function PlaneIcon() {
  return <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24"><path d="M21 4 3 11l6 2.5M21 4l-3 16-9-6.5M21 4 9 13.5V19l3-3" /></svg>;
}

/**
 * The project links a coin has (X, website, Telegram), each a small glyph that opens in a new tab.
 * They sit above a row's stretched link, so they stay pressable; a link the coin lacks is left out.
 */
export function CoinLinks({ symbol, links }: Readonly<{ symbol: string; links: CoinLinkSet }>) {
  const open = { className: styles.link, rel: "noopener noreferrer", target: "_blank" } as const;
  return <>
    {links.x ? <a {...open} aria-label={`${symbol} on X`} data-slot="coin-link" href={links.x}><XLogo /></a> : null}
    {links.website ? <a {...open} aria-label={`${symbol} website`} data-slot="coin-link" href={links.website}><GlobeIcon /></a> : null}
    {links.telegram ? <a {...open} aria-label={`${symbol} on Telegram`} data-slot="coin-link" href={links.telegram}><PlaneIcon /></a> : null}
  </>;
}
