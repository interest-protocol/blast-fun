import type { DesktopCoin } from "./coin.ts";

/** The coin's own X, website and Telegram, each its own link beside the row's. */
export function CoinLinks({ className, coin }: Readonly<{ className: string; coin: DesktopCoin }>) {
  const { x, web, telegram } = coin.links;
  return (
    <>
      {x ? (
        <a aria-label={`${coin.name} on X`} className={className} href={x} rel="noopener noreferrer" target="_blank">
          <svg aria-hidden="true" fill="currentColor" viewBox="0 0 24 24">
            <path d="M17.8 3h3.1l-6.8 7.7L22 21h-6.2l-4.9-6.3L5.3 21H2.2l7.2-8.3L2 3h6.4l4.4 5.8L17.8 3Zm-1.1 16.2h1.7L7.4 4.7H5.6l11.1 14.5Z" />
          </svg>
        </a>
      ) : null}
      {web ? (
        <a aria-label={`${coin.name} website`} className={className} href={web} rel="noopener noreferrer" target="_blank">
          <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="9" />
            <path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3Z" />
          </svg>
        </a>
      ) : null}
      {telegram ? (
        <a aria-label={`${coin.name} on Telegram`} className={className} href={telegram} rel="noopener noreferrer" target="_blank">
          <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
            <path d="M21 4 3 11l6 2.5M21 4l-3 16-9-6.5M21 4 9 13.5V19l3-3" />
          </svg>
        </a>
      ) : null}
    </>
  );
}
