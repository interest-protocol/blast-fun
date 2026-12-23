import { MainAction } from "#web/components/blast-ui/kit/MainAction.tsx";

import styles from "./commit.module.css";

/** The line under the presale form's main button. */
export function CommitLock() {
  return <p className={styles.commitTerms}>Locked until close. Unallocated payment refunded; full refund if the target is missed.</p>;
}

/** The Buy sheet's footer while the sale is read: the button and its line already stand where the form puts them. */
export function CommitLoadingFooter() {
  return <div className={styles.purchaseFooter}>
    <MainAction onPress={() => undefined} verb="Buy allocation" waiting="Loading presale terms" />
    <CommitLock />
  </div>;
}
