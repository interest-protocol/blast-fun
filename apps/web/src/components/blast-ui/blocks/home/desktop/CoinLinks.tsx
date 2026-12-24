import { GlobeIcon, TelegramIcon, XLogo } from "../../../Icons.tsx";
import type { DesktopCoin } from "./coin.ts";

/** The coin's own X, website and Telegram, each its own link beside the row's. */
export function CoinLinks({ className, coin }: Readonly<{ className: string; coin: DesktopCoin }>) {
  const { x, web, telegram } = coin.links;
  return (
    <>
      {x ? (
        <a aria-label={`${coin.name} on X`} className={className} href={x} rel="noopener noreferrer" target="_blank">
          <XLogo />
        </a>
      ) : null}
      {web ? (
        <a aria-label={`${coin.name} website`} className={className} href={web} rel="noopener noreferrer" target="_blank">
          <GlobeIcon />
        </a>
      ) : null}
      {telegram ? (
        <a aria-label={`${coin.name} on Telegram`} className={className} href={telegram} rel="noopener noreferrer" target="_blank">
          <TelegramIcon />
        </a>
      ) : null}
    </>
  );
}
