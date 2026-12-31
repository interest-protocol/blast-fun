import type { PublicVesting } from "@blast/core/modules/vesting/model.ts";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { duration } from "#web/lib/vesting/directory.ts";
import { unlockDate } from "#web/lib/vesting/schedule-display.ts";
import clsx from "clsx";
import { compactVestingAmount, exactAmount } from "#web/lib/vesting/amount-display.ts";
import { CopyValue } from "../../kit/CopyValue.tsx";
import fade from "../../FadeCard.module.css";
import { LockIcon, ScheduleIcon } from "../../Icons.tsx";
import { RiskBadge } from "./VestingList.tsx";
import styles from "./OneTimeRelease.module.css";

type Props = Readonly<{ schedule: PublicVesting; now: bigint; unlock: bigint; symbol: string; /** Shows no amount: the reader hides theirs. */ hidden?: boolean }>;

export function OneTimeRelease({ schedule, now, unlock, symbol, hidden = false }: Props) {
  const { day, clock } = unlockDate(unlock);
  const exact = exactAmount(schedule.total, schedule.coin_decimals);
  const compact = compactVestingAmount(schedule.total, schedule.coin_decimals);
  const amount = <span className={styles.tokens}>{hidden ? HIDDEN_AMOUNT : compact}<span>{symbol}</span></span>;
  const locked = now < unlock && schedule.status === "active";
  return (
    <div className={clsx("card", fade.surface, styles.release)}>
      <div className={styles.row}>
        <h2>{locked ? <LockIcon /> : <ScheduleIcon name="paid" />}One-time release</h2>
        <RiskBadge row={schedule} />
      </div>
      <div className={styles.amount}>
        {hidden || exact === compact ? amount : (
          <CopyValue label="total allocation" value={exact + " " + symbol}>{amount}</CopyValue>
        )}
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
