import { HIDDEN_AMOUNT, shortAddress } from "@blast/core/web/format.ts";
import { vestingPath } from "@blast/core/modules/vesting/model.ts";
import { coinDisplayAlias } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { compactVestingAmount, displayVestingAmount } from "#web/lib/vesting/amount-display.ts";
import { directoryAmounts, payable, timing, upcoming, type DirectoryRow } from "#web/lib/vesting/directory.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { IntentLink } from "../../NavigationLink.tsx";
import { KitButtonLink } from "../../kit/KitButton.tsx";
import { ScheduleIcon } from "../../kit/icons.tsx";
import { RiskBadge } from "../vesting/VestingList.tsx";
import { SkeletonBox, SkeletonRegion, SkeletonText } from "../../Skeleton.tsx";
import styles from "./VestingRecord.module.css";
import rowStyles from "./VestingRecordRow.module.css";
import badgeStyles from "../vesting/VestingList.module.css";

function Asset({ row }: Readonly<{ row: DirectoryRow }>) {
  const symbol = coinDisplayAlias(row.coin_type)?.symbol ?? row.coin_symbol ?? "Coin";
  return <span className={styles.asset}>
    <CoinMark showInitial coin={{ key: row.coin_type, symbol, iconUrl: row.coin_icon_url }} size={28} />
    {symbol}
  </span>;
}

function unlocks(rows: readonly DirectoryRow[], now: bigint) {
  return rows.flatMap(row => {
    const next = upcoming(row, now);
    if (!next) return [];
    const when = timing(row, now, next);
    return [{ row, next, when }];
  }).sort((a, b) => Number(a.next.time - b.next.time)).slice(0, 2);
}

function NextReleases({ rows, now }: Readonly<{ rows: readonly DirectoryRow[]; now: bigint }>) {
  const entries = unlocks(rows, now);
  if (!entries.length) return null;
  return <section>
    <h2>Next releases</h2>
    <div className={styles.releases}>
      {entries.map(({ row, next, when }) => <IntentLink key={row.schedule_id} href={vestingPath(row.schedule_id)} className={"k-glass-thick " + styles.release}>
        <Asset row={row} />
        {when === "Streaming" ? <strong>{when}</strong> : <>
          <strong>+{compactVestingAmount(next.amount, row.coin_decimals)}</strong>
          <span>{when}</span>
        </>}
      </IntentLink>)}
    </div>
  </section>;
}

type RecordProps = Readonly<{
  rows: readonly DirectoryRow[];
  now: bigint;
  wallet: string;
  receiving: boolean;
  hidden?: boolean;
  /** The screen's public names (Blast account, then SuiNS) for an address on a schedule. */
  name?: (row: DirectoryRow, address: string) => string | undefined;
  /** Reports the rows in view, so names are read only for what shows. */
  observe?: (node: HTMLElement | null) => void | (() => void);
}>;

/** Who receives a schedule, in the words a person knows them by: You, their account or SuiNS name, else the short address. */
function beneficiaryLabel(row: DirectoryRow, wallet: string, name: RecordProps["name"]) {
  return row.beneficiary === wallet ? "You" : name?.(row, row.beneficiary) ?? shortAddress(row.beneficiary, 4, 3);
}

export function VestingRecord({ rows, now, wallet, receiving, hidden, name, observe }: RecordProps) {
  const ready = receiving && !hidden ? rows.filter(row => payable(row, wallet, now)) : [];
  return <div className={styles.record}>
    {ready.length > 0 && <section>
      <h2>Available to claim</h2>
      {ready.map(row => {
        const amount = directoryAmounts(row, now)?.releasable;
        if (!amount) return null;
        return <div className={styles.available} key={row.schedule_id}>
          <div><Asset row={row} /><strong>{displayVestingAmount(amount, row.coin_decimals)}</strong></div>
          <KitButtonLink href={vestingPath(row.schedule_id)} variant="primary" size="lg" aria-label={"Claim from schedule " + shortAddress(row.schedule_id)}>Claim</KitButtonLink>
        </div>;
      })}
    </section>}
    {receiving && !hidden && <NextReleases rows={rows} now={now} />}
    <section>
      <h2>Schedules</h2>
      {rows.map(row => {
        const locked = directoryAmounts(row, now)?.unvested;
        return <IntentLink ref={observe} data-stat={observe ? row.schedule_id : undefined} className={styles.schedule + " " + rowStyles.row} key={row.schedule_id} href={vestingPath(row.schedule_id)}>
          <div><span className={rowStyles.head}><Asset row={row} /><RiskBadge row={row} /></span></div>
          {!receiving && <span className={rowStyles.beneficiary}>Beneficiary<b title={row.beneficiary}>{beneficiaryLabel(row, wallet, name)}</b></span>}
          <span className={styles.total}>Total<b>{hidden ? HIDDEN_AMOUNT : compactVestingAmount(row.total, row.coin_decimals)}</b></span>
          {locked !== undefined && row.status === "active" ? <span>Locked<b>{hidden ? HIDDEN_AMOUNT : compactVestingAmount(locked, row.coin_decimals)}</b></span> : <span>Paid<b>{hidden ? HIDDEN_AMOUNT : compactVestingAmount(row.released, row.coin_decimals)}</b></span>}
          <ScheduleIcon name="open" />
        </IntentLink>;
      })}
    </section>
  </div>;
}

/** Schedules before their read: the Schedules heading and rows in the real row's grid, so rows land without moving anything. */
export function VestingRecordSkeleton({ label = "Loading vestings", count = 4, receiving = true }: Readonly<{ label?: string; count?: number; receiving?: boolean }>) {
  return <SkeletonRegion className={styles.record} label={label} listPending>
    <section aria-hidden="true">
      <h2>Schedules</h2>
      {Array.from({ length: count }, (_, row) => <div className={styles.schedule + " " + rowStyles.row} key={row}>
        <div><span className={rowStyles.head}><span className={styles.asset}><SkeletonBox className={styles.markSkeleton} round /><SkeletonText>COIN</SkeletonText></span><span className={badgeStyles.badge}><SkeletonText>Irrevocable</SkeletonText></span></span></div>
        {receiving ? null : <span className={rowStyles.beneficiary}>Beneficiary<b><SkeletonText>0x12…abc</SkeletonText></b></span>}
        <span className={styles.total}>Total<b><SkeletonText>12.5M</SkeletonText></b></span>
        <span>Locked<b><SkeletonText>8.2M</SkeletonText></b></span>
        <ScheduleIcon name="open" />
      </div>)}
    </section>
  </SkeletonRegion>;
}
