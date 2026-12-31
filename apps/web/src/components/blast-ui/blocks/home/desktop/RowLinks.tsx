import clsx from "clsx";

import { CoinPostQuantumLink } from "../../../CoinPostQuantumLink.tsx";
import { DotsIcon } from "../../../Icons.tsx";
import { kitSlots } from "../../../kit/board-slots.ts";
import { CopyControl } from "../../../kit/CopyControl.tsx";
import { KitPopover, KitPopoverPanel, KitPopoverTrigger } from "../../../kit/KitPopover.tsx";
import { RowFollow } from "../RowFollow.tsx";
import { CoinLinks } from "./CoinLinks.tsx";
import type { DesktopCoin } from "./coin.ts";
import styles from "./RowLinks.module.css";

/** Copy and follow, then the coin's own links, after its ticker on a row or a card. Where they do not fit, one button opens them. */
export function RowLinks({ coin }: Readonly<{ coin: DesktopCoin }>) {
  const { x, web, telegram } = coin.links;
  const count = [x, web, telegram, coin.postQuantum].filter(Boolean).length;
  const copyLabel = `Copy ${coin.name} address`;
  if (!count) return <><CopyControl aria-label={copyLabel} value={coin.address} /><RowFollow coin={coin} /></>;
  const label = `Links for ${coin.symbol}`;
  const links = (
    <>
      {coin.postQuantum ? <CoinPostQuantumLink coinName={coin.name} digest={coin.postQuantum} size="sm" /> : null}
      <CoinLinks className={kitSlots.rowSocial} coin={coin} />
    </>
  );
  return (
    <>
      <CopyControl className={styles.inlineCopy} aria-label={copyLabel} value={coin.address} />
      <RowFollow coin={coin} />
      <span className={styles.options} data-count={count} data-links="">
        <span className={styles.links}>{links}</span>
        <KitPopover>
          <KitPopoverTrigger aria-label={label} className={clsx(kitSlots.rowControl, styles.more)}><DotsIcon /></KitPopoverTrigger>
          <KitPopoverPanel title={label}>
            <div className={styles.actions}><CopyControl aria-label={copyLabel} value={coin.address} />{links}</div>
          </KitPopoverPanel>
        </KitPopover>
      </span>
    </>
  );
}
