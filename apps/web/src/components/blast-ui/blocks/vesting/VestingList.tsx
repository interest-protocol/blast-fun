import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { coinDisplayAlias } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { vestingPath } from "@blast/core/modules/vesting/model.ts";
import { displayVestingAmount } from "#web/components/vesting/amount-display.ts";
import { directoryAmounts, developerRole, payable, timing, type DirectoryRow } from "#web/components/vesting/directory.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { CopyAddress } from "../../CopyAddress.tsx";
import { KitButtonLink } from "../../kit/KitButton.tsx";
import { IntentLink } from "../../NavigationLink.tsx";
import styles from "./VestingList.module.css";

export function VestingList({ rows, now, wallet, hidden = false }: Readonly<{
  rows: readonly DirectoryRow[]; now: bigint; wallet: string | null; hidden?: boolean;
}>) {
  return <div className={styles.list}>{rows.map(row => {
    const amounts = directoryAmounts(row, now);
    const claim = payable(row, wallet, now);
    const role = developerRole(row);
    const symbol = coinDisplayAlias(row.coin_type)?.symbol ?? row.coin_symbol ?? row.coin_type.split("::").at(-1);
    const amount = (atoms: bigint | string | undefined) => hidden ? HIDDEN_AMOUNT :
      atoms === undefined ? "—" : displayVestingAmount(atoms, row.coin_decimals);
    return <article className={styles.row} key={row.schedule_id}>
      <div className={styles.asset}>
        <CoinMark coin={{ key: row.coin_type, coinType: row.coin_type, iconUrl: row.coin_icon_url }} size={40} />
        <div>
          <IntentLink className={styles.symbol} href={"/vesting?coin=" + encodeURIComponent(row.coin_type)}>{symbol}</IntentLink>
          <div className={styles.note}>{timing(row, now)}</div>
        </div>
      </div>
      <dl className={styles.values}>
        <div><dt>Total</dt><dd>{amount(row.total)}</dd></div>
        <div><dt>Locked</dt><dd>{amount(amounts?.unvested)}</dd></div>
        <div><dt>{row.status === "active" ? "Claimable" : "Claimed"}</dt>
          <dd>{amount(row.status === "active" ? amounts?.releasable : row.released)}</dd></div>
      </dl>
      <div className={styles.action}>
        <KitButtonLink size="lg" variant={claim ? "primary" : "default"} href={vestingPath(row.schedule_id)}>
          {claim ? "Claim" : "View"}
        </KitButtonLink>
      </div>
      <div className={styles.meta}>
        {role && <strong>{role}</strong>}
        {row.developer === null && <span>Dev unknown</span>}
        <span>{row.refund_recipient ? "Cancelable" : "Irrevocable"}</span>
        {row.creator && <CopyAddress inline label="From" value={row.creator} copyLabel="Copy creator address" />}
        <CopyAddress inline label="To" value={row.beneficiary} copyLabel="Copy recipient address" />
        <CopyAddress inline value={row.coin_type} copyLabel="Copy coin type" />
      </div>
    </article>;
  })}</div>;
}
