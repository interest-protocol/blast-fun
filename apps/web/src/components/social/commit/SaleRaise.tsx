import { fillPct, qm, quoteOf, raisedAmount, readsInCoin, servedUsd, usdc } from "@blast/core/web/format.ts";
import { sheetBarStage, tinySaleFunding } from "@blast/core/modules/presale/presentation.ts";

import { ProgressBar } from "#web/components/blast-ui/ProgressBar.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { coinCount, wholeCount } from "#web/components/blast-ui/tween-num.ts";
import { CoinTweenNum, TweenNum } from "#web/components/blast-ui/use-tween-num.tsx";

import type { CommitSaleRead } from "./commit-view";
import styles from "./commit.module.css";

/** How far a presale is, over the form that buys into it. Not drawn for a sale that has not opened, as §11 has it. */
export function SaleRaise({ detail, followed = 0 }: Readonly<{ detail: CommitSaleRead; followed?: number }>) {
  const sale = detail.presale;
  if (sale.phase === "pending") return null;
  // R3-40: the raise in the sale's own coin (the gate's `qm`): `$184,221 of $250,000`, `99,970 SUI of 100,000 SUI`.
  const quote = quoteOf(sale);
  const shown = raisedAmount(quote, { usd: sale.raised_usd, atoms: sale.raised_atoms }, { usd: sale.target_usd, atoms: sale.target_atoms });
  const raised = qm(quote, shown);
  const tiny = tinySaleFunding(sale);
  const target = tiny?.target ?? qm(quote, { usd: sale.target_usd, atoms: sale.target_atoms });
  // OA-28 M3: the raise counts to each new figure (the gate's `paintRaise`), in dollars or in the sale's coin.
  const raisedUsd = shown.usd === null ? null : servedUsd(shown.usd, shown.atoms);
  const count = readsInCoin(quote) ? coinCount(quote, shown.atoms) : null;
  const raisedNum =
    raised === null ? "—" : count !== null ? <CoinTweenNum count={count} /> : !readsInCoin(quote) && raisedUsd !== null ? <TweenNum format={usdc} value={raisedUsd} /> : raised;
  // The gate's `fillPct`: floored below 100, so 99.7% never reads as full (and 73.7% reads 73%, as the sale page does).
  const pct = fillPct(sale.fill_bps);
  return (
    <div className={styles.mraise}>
      <div className={styles.raiseRow}>
        <b>{tiny?.raised ?? raisedNum}</b>
        <span>of {target ?? "its target"}</span>
      </div>
      <ProgressBar pct={Math.min(100, pct)} stage={sheetBarStage(sale.phase)} />
      <div className={styles.legend}>
        <span>
          <TweenNum format={wholeCount} value={sale.participants} /> {sale.participants === 1 ? "backer" : "backers"}{followed > 0 ? ` · ${followed} you follow` : ""}
        </span>
        <span>{pct}% of target</span>
      </div>
    </div>
  );
}

/** Its place while the sale is read. */
export function SaleRaiseLoading() {
  return (
    <div className={styles.mraise}>
      <div className={styles.raiseRow}><b><SkeletonText>000 SUI</SkeletonText></b><span><SkeletonText>of 0,000 SUI</SkeletonText></span></div>
      <ProgressBar pct={0} stage={null} />
      <div className={styles.legend}><span><SkeletonText>00 backers</SkeletonText></span><span><SkeletonText>00% of target</SkeletonText></span></div>
    </div>
  );
}
