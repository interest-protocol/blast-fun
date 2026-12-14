import clsx from "clsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { SkeletonBox, SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";

import { cx } from "../create/cx";
import { lcx, launchSlots } from "./lcx";
import styles from "./launch-card.module.css";

export function LaunchLoading() {
  return (
    <div className={clsx(cx("createPage"), lcx("lc-page"))} data-create-page="" data-launch-page="">
      <PageHeader title="Launch a coin" />
      <div className={cx("cr-body")}><LaunchLoadingFields /></div>
    </div>
  );
}

/** Use the form's responsive tracks while the account and rules load. */
export function LaunchLoadingFields() {
  return (
    <SkeletonRegion className={clsx(kitSlots.card, styles.card, lcx(launchSlots.wait))} label="Loading launch settings">
      <div className={styles.identity}>
        <SkeletonBox className={clsx(styles.logoCol, styles.waitLogo)} />
        <div className={styles.names}>
          {["Name", "Ticker"].map(label => (
            <div className={cx("cr-field")} key={label}>
              <span className={cx("cr-label")}><SkeletonText>{label}</SkeletonText></span>
              <SkeletonBox className={styles.waitInput} />
            </div>
          ))}
        </div>
        <div className={styles.links}><SkeletonBox className={styles.waitInput} /></div>
      </div>
      <div className={styles.pair}><span className={styles.pairLabel}><SkeletonText>Trading pair</SkeletonText></span><SkeletonBox className={styles.waitPair} /></div>
      <dl className={styles.summary}>
        {["Opening FDV", "Graduation FDV", "Your fee share"].map(label => (
          <div key={label}><dt><SkeletonText>{label}</SkeletonText></dt><dd><SkeletonText>000.00</SkeletonText></dd></div>
        ))}
      </dl>
      <div className={styles.options}>
        <div className={styles.section}><SkeletonBox className={styles.waitInput} /></div>
        <div className={styles.buy}>
          <div className={styles.quantumName}><SkeletonText>First buy</SkeletonText></div>
          <SkeletonBox className={styles.waitInput} />
        </div>
        <div className={styles.quantum}>
          <div className={styles.quantumName}><span><SkeletonText>Post-quantum</SkeletonText><span className={styles.detail}> <SkeletonText>publishing</SkeletonText></span></span></div>
          <span className={styles.quantumFee}><SkeletonText>+0 SUI</SkeletonText></span>
          <SkeletonBox className={styles.waitSwitch} />
        </div>
      </div>
      <div className={styles.advanced}><SkeletonBox className={styles.waitRow} /></div>
      <div className={styles.finish}>
        <div className={styles.charges}>
          {["Creation fee", "Gas reserve"].map(label => (
            <div className={styles.charge} key={label}><SkeletonText>{label}</SkeletonText><b><SkeletonText>0 SUI</SkeletonText></b></div>
          ))}
        </div>
        <p className={styles.note}><SkeletonText>Add a name, a ticker and a logo to launch.</SkeletonText></p>
        <SkeletonBox className={styles.waitAction} />
      </div>
    </SkeletonRegion>
  );
}
