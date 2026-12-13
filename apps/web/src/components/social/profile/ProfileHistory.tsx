import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";

import styles from "./profile-board.module.css";

/**
 * The History tab.
 *
 * **There is no read behind this yet, and it does not pretend there is.** Jose's ruling asks History
 * to cover what P&L covers — every Blast trade, on any venue — and no endpoint answers that per
 * account today:
 *
 * - `GET /api/social/me/transactions` logs what Blast itself sent, which its own contract says is not
 *   the authority for what the chain did; a trade routed outside Blast is absent from it, so a History
 *   built on it would disagree with the P&L figure in the pill above.
 * - `GET /api/social/me/home/trades` has the right coverage but needs a `coin`, so a whole account
 *   would be one request per position.
 * - `GET /api/social/profiles/{callsign}/items` is the social feed: it drops trades under a dollar and
 *   everything before the account started sharing.
 *
 * The rows exist, per account and across venues, in `chain_read_v1.blast_pnl_activity` — already read
 * by `readPnlLedger` and then aggregated away. Which of those becomes History is Jose's call, so the
 * tab keeps its place and its height and says plainly that it has nothing, rather than showing a
 * number nobody measured.
 */
export function ProfileHistory() {
  return (
    <div className={styles.panel}>
      <EmptyState title="No history yet">Your trades will be listed here.</EmptyState>
    </div>
  );
}
