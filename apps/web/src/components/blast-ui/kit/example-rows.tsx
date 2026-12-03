/*
 * Two rows of the frozen board rebuilt from the kit, for the examples of the pieces inside
 * them (Delta, Price, QuickBuy, Sparkline): a piece is proven where it sits, with the row around it.
 * The rows themselves belong to the block layer; these copy the board's markup exactly.
 */
import styles from "./example-rows.module.css";
import { Delta, RollText } from "./Delta.tsx";
import { Price } from "./Price.tsx";
import { QuickBuy, QuickBuyDock } from "./QuickBuy.tsx";
import { Sparkline } from "./Sparkline.tsx";
import { HotTag } from "./Tag.tsx";
import { TileRing } from "./Tile.tsx";

/** The phone New lane's first rich row: Paper Moon, $0.0₅94, $9.4K, +1.8%, quick buy 10 SUI. */
export function PhoneMoonRow({ busy = false }: Readonly<{ busy?: boolean }>) {
  return (
    <div className={styles.phone}>
      <div className={`m-qbw ${styles.qbw}`}>
        <a className="k-row m lr-rich" href="#moon">
          <TileRing form="rich" progress={24} symbol="MOON" tone="neutral" />
          <span className="k-row-main">
            <span className="lr-l1">
              <span className="lr-tk"><span>MOON</span><span className="vh">, <span>Paper Moon</span></span></span>
            </span>
            <span className="k-row-sub lr-l2">
              <Price form="phone" usd="0.0000094" />
              <span aria-hidden="true" className="lr-soc">
                <svg aria-hidden="true" fill="none" height="13" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24" width="13">
                  <path d="M4 4h4.5L20 20h-4.5zM19.5 4l-6.3 7.2M4.5 20l6.3-7.2" />
                </svg>
              </span>
              <span className="num"><span>2m</span></span>
            </span>
          </span>
          <span className="num lr-end">
            <span aria-hidden="true" className="lr-mc"><RollText text="$9.4K" /></span>
            <Delta digits dir="up" hidden text="+1.8%" />
          </span>
          <span className="vh">, market cap <span>$9.4K</span>, <span>up 1.8%</span><span>, 2m old, on X</span></span>
        </a>
        <QuickBuy amount="10" busy={busy} coin="SUI" form="phone" label="Quick buy 10 SUI of Paper Moon" />
      </div>
    </div>
  );
}

/** The desktop New lane's Radial row: HOT, $0.0₄126, $12.6K, −1.8%, quick buy 2 SUI. */
export function DesktopRadRow({ busy = false, disabled = false }: Readonly<{ busy?: boolean; disabled?: boolean }>) {
  return (
    <div className={styles.desktop}>
      <div className="k-qb" data-t="RAD">
        <div className="k-row lr2">
          <a aria-label="Radial, RAD, price $0.0₄126, market cap $12.6K, −1.8% in 24 hours, 2h old, Bonding 32%, hot" className="lr2-lnk" href="#rad" />
          <TileRing form="desktop" progress={32} symbol="RAD" tone="warn" />
          <span className="k-row-main">
            <span className="lr2-l1">
              <b><span>RAD</span></b>
              {/* eslint-disable-next-line blast-ui/shared-controls -- the board's copy control, drawn as plain markup until the row block owns it */}
              <button aria-label="Copy Radial address" className="lr2-cp" data-on="false" title="Copy address" type="button">
                <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
                  <rect height="11" rx="2.5" width="11" x="9" y="9" />
                  <path d="M15 9V6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15H9" />
                </svg>
              </button>
              <HotTag form="desktop" />
            </span>
            <span className="lr2-l2">
              <Price form="desktop" usd="0.0000126" />
              <span className="num"><span>2h</span></span>
              <a aria-label="Radial on X" className="lr2-so" href="#x-rad">
                <svg aria-hidden="true" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M17.8 3h3.1l-6.8 7.7L22 21h-6.2l-4.9-6.3L5.3 21H2.2l7.2-8.3L2 3h6.4l4.4 5.8L17.8 3Zm-1.1 16.2h1.7L7.4 4.7H5.6l11.1 14.5Z" />
                </svg>
              </a>
              <a aria-label="Radial website" className="lr2-so" href="#web-rad">
                <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3Z" />
                </svg>
              </a>
            </span>
          </span>
          <span aria-hidden="true" className="num lr-end">
            <span className="lr-mc"><RollText text="$12.6K" /></span>
            <Delta digits dir="down" flash text="−1.8%" />
          </span>
        </div>
        <QuickBuyDock place="row">
          <QuickBuy amount="2" busy={busy} coin="SUI" disabled={disabled} form="desktop" label="Quick buy 2 SUI of Radial" />
        </QuickBuyDock>
      </div>
    </div>
  );
}

/** August's line on the board: its last two hours (4 points), ending at its market cap now, +3.8%. */
export const AUG_LINE = [96.33911368015414, 95.36287732819524, 96.93300182628961, 100];

/** RCLUB's line on the board: a day of 22 points, down 2.4%. */
export const RCLUB_LINE = [
  102.45901639344262, 102.39732242283547, 102.37087822308438, 101.36971795309381, 101.14870419489863, 100.0735362997658,
  100.43064770118816, 100.88248218344948, 100.8826762285319, 101.90131779169239, 100.99594963976347, 100.76350149755672,
  100.30876955059351, 99.70684563149445, 99.0747771202404, 100.08852215955085, 99.51504681644904, 98.77868270327268,
  99.60650105922493, 98.99525568788091, 99.4414622303318, 100,
];

/** The phone Graduated lane's first row: August, graduated, $148K, +3.8% with its line, quick buy 10 SUI. */
export function PhoneAugRow() {
  return (
    <div className={styles.phone}>
      <div className={`m-qbw ${styles.qbw}`}>
        <a className="k-row m" href="#aug">
          <TileRing form="line" progress="graduated" symbol="AUG" tone="warn" />
          <span className="k-row-main">
            <span className="k-row-title k-name"><span><span>August</span></span></span>
            <span className="k-row-sub">
              <span className="lr-tk"><span>AUG</span></span>
              <Sparkline form="sub" values={AUG_LINE} />
            </span>
          </span>
          <span className="num lr-end">
            <span className="lr-mc">
              <span className="vh">Market cap </span>
              <span aria-hidden="true"><RollText text="$148K" /></span>
              <span className="vh"><span>$148K</span></span>
            </span>
            <Delta digits dir="up" hidden text="+3.8%" />
          </span>
          <span className="vh">, <span>24 hours +3.8%</span><span>, 2h ago</span></span>
        </a>
        <QuickBuy amount="10" coin="SUI" form="phone" label="Quick buy 10 SUI of August" />
      </div>
    </div>
  );
}

/** The desktop Graduated lane's last row: RCLUB, graduated, $61.8K, −2.4% with its line. */
export function DesktopRclubRow() {
  return (
    <div className={styles.desktop}>
      <div className="k-qb" data-t="RCLUB">
        <a className="k-row" href="#rclub">
          <TileRing form="line" progress="graduated" symbol="RCLUB" tone="neutral" />
          <span className="k-row-main">
            <span className="k-row-title k-name"><span><span>RCLUB</span></span></span>
            <span className="k-row-sub ps-sub"><span className="ps-tk"><span>RCLUB</span></span></span>
          </span>
          <Sparkline form="row" values={RCLUB_LINE} />
          <span className="num lr-end">
            <span className="lr-mc">
              <span className="vh">Market cap </span>
              <span aria-hidden="true"><RollText text="$61.8K" /></span>
              <span className="vh"><span>$61.8K</span></span>
            </span>
            <Delta digits dir="down" hidden text="−2.4%" />
          </span>
          <span className="vh">, <span>24 hours −2.4%</span><span>, 1d ago</span></span>
          <svg aria-hidden="true" className="k-chev" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
            <path d="m9 6 6 6-6 6" />
          </svg>
        </a>
        <QuickBuyDock place="row">
          <QuickBuy amount="2" coin="SUI" form="desktop" label="Quick buy 2 SUI of RCLUB" />
        </QuickBuyDock>
      </div>
    </div>
  );
}
