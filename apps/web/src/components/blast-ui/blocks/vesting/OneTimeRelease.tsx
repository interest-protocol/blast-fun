import type { PublicVesting } from "@blast/core/modules/vesting/model.ts";
import { duration } from "#web/lib/vesting/directory.ts";
import { unlockDate } from "#web/lib/vesting/schedule-display.ts";
import { TokenAmount } from "#web/components/vesting/DetailValues.tsx";
import { LockIcon, ScheduleIcon } from "../../kit/icons.tsx";
import { RiskBadge } from "./VestingList.tsx";
import styles from "./OneTimeRelease.module.css";

type Props = Readonly<{ schedule: PublicVesting; now: bigint; unlock: bigint; symbol: string }>;

export function OneTimeRelease({ schedule, now, unlock, symbol }: Props) {
  const { day, clock } = unlockDate(unlock);
  const locked = now < unlock && schedule.status === "active";
  return (
    <div className={`card ${styles.release}`}>
      <div className={styles.row}>
        <h2>{locked ? <LockIcon /> : <ScheduleIcon name="paid" />}One-time release</h2>
        <RiskBadge row={schedule} />
      </div>
      <div className={styles.amount}>
        <TokenAmount compact="short" label="total allocation" value={schedule.total} symbol={symbol} decimals={schedule.coin_decimals} />
        <span className={styles.percent}>100%</span>
      </div>
      <div className={styles.row}>
        <strong><ScheduleIcon name="next" />{day}{clock && " · " + clock}</strong>
        {locked && <span>{duration(unlock - now, false)}</span>}
      </div>
      <p>{locked ? "All tokens unlock at once." : "All tokens unlocked."}</p>
    </div>
  );
}
