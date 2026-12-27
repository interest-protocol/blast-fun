"use client";

import clsx from "clsx";
import { LaunchOverview } from "#web/components/blast-ui/blocks/launch/LaunchOverview.tsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import { TransactionForm } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { SkeletonBox, SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";

import { cx } from "../create/cx";
import { CrMessage } from "../create/fields";
import { launchPageDock } from "./launch-end.tsx";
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

const waitingFacts = ["Required balance", "Available"].map((label) => ({ label, value: null }));

/** The form itself while the account and rules load, with the message line every field keeps, so nothing moves when they arrive. */
export function LaunchLoadingFields() {
  return (
    <SkeletonRegion className={clsx(kitSlots.card, styles.card, lcx(launchSlots.wait))} label="Loading launch settings">
      <TransactionForm aria-label="Coin launch" dock={launchPageDock} facts={waitingFacts} waiting action={{ verb: "Launch", waiting: true, onPress: () => undefined }}
        inputs={<>
          <div className={styles.identity}>
            <div className={clsx(cx("cr-logo-col"), styles.logoCol)}><SkeletonBox className={styles.waitLogo} /><CrMessage /></div>
            <div className={styles.names}>
              {["Name", "Ticker"].map(label => (
                <div className={cx("cr-field")} key={label}>
                  <span className={cx("cr-label")}><SkeletonText>{label}</SkeletonText></span>
                  <SkeletonBox className={styles.waitInput} />
                  <CrMessage />
                </div>
              ))}
            </div>
          </div>
          {["Trading pair", "First buy"].map(label => (
            <div className={styles.pair} key={label}>
              <span className={styles.pairLabel}><SkeletonText>{label}</SkeletonText></span><SkeletonBox className={styles.waitInput} />
              <CrMessage />
            </div>
          ))}
          <LaunchOverview loading />
        </>}
        settings={["Post-quantum", "Description", "Creator fees", "Advanced"].map(label => <SkeletonBox className={styles.waitRow} key={label} />)} />
    </SkeletonRegion>
  );
}
