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
import styles from "./VestingRecord.module.css";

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
}>;

export function VestingRecord({ rows, now, wallet, receiving, hidden }: RecordProps) {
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
        return <IntentLink className={styles.schedule} key={row.schedule_id} href={vestingPath(row.schedule_id)}>
          <div><Asset row={row} /><RiskBadge row={row} />{!receiving && <small>{row.beneficiary === wallet ? "Beneficiary" : "To " + shortAddress(row.beneficiary)}</small>}</div>
          <span className={styles.total}>Total<b>{hidden ? HIDDEN_AMOUNT : compactVestingAmount(row.total, row.coin_decimals)}</b></span>
          {locked !== undefined && row.status === "active" ? <span>Locked<b>{hidden ? HIDDEN_AMOUNT : compactVestingAmount(locked, row.coin_decimals)}</b></span> : <span>Paid<b>{hidden ? HIDDEN_AMOUNT : compactVestingAmount(row.released, row.coin_decimals)}</b></span>}
          <ScheduleIcon name="open" />
        </IntentLink>;
      })}
    </section>
  </div>;
}
