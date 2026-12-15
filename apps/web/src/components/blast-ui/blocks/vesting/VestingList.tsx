import { HIDDEN_AMOUNT, shortAddress } from "@blast/core/web/format.ts";
import { coinDisplayAlias } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { formatVestingAmount, vestingPath } from "@blast/core/modules/vesting/model.ts";
import { compactVestingAmount } from "#web/components/vesting/amount-display.ts";
import { directoryAmounts, duration, lockState, payable, timeline, timing, upcoming, type DirectoryRow } from "#web/components/vesting/directory.ts";
import { vestingDate } from "#web/components/vesting/schedule-display.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { CopyControl } from "../../kit/CopyControl.tsx";
import { CopyAddress } from "../../CopyAddress.tsx";
import { KitButtonLink } from "../../kit/KitButton.tsx";
import { IconButtonLink } from "../../kit/IconButton.tsx";
import { LockIcon, ScheduleIcon } from "../../kit/icons.tsx";
import { Tag } from "../../kit/Tag.tsx";
import { IntentLink } from "../../NavigationLink.tsx";
import styles from "./VestingList.module.css";

const badges = { Irrevocable: "firm", Cancelable: "risk", Canceled: "canceled", "Paid out": "paid" } as const;

export function RiskBadge({ row }: Readonly<{ row: DirectoryRow }>) {
  const state = lockState(row);
  const badge = badges[state];
  return <span className={styles.badge} data-state={badge}><ScheduleIcon name={badge} />{state}</span>;
}

function Wallet({ address, developer, wallet, creator }: Readonly<{
  address: string | null; developer?: string | null; wallet: string | null; creator?: boolean;
}>) {
  if (!address) return <span aria-label="Unknown creator">—</span>;
  const dev = address === developer;
  const role = creator ? "creator" : "recipient";
  return <span className={styles.wallet}>
    {dev && <Tag variant="live">DEV</Tag>}
    <CopyAddress inline name={wallet === address ? "You" : shortAddress(address, 4, 3)}
      value={address} copyLabel={`Copy ${dev ? "developer " : ""}${role} address`} />
  </span>;
}

function ScheduleTime({ row, now }: Readonly<{ row: DirectoryRow; now: bigint }>) {
  const span = timeline(row, now);
  if (!span) return null;
  const { term, remaining, end } = span;
  const dates = term ? vestingDate(term.start) + " → " + vestingDate(end) : vestingDate(end);
  if (row.status !== "active" || row.total === row.released) {
    return term && <div className={styles.time} title={dates}>Planned · {duration(term.total)}</div>;
  }
  if (!term) return <div className={styles.time} title={dates}>{duration(remaining)} left</div>;
  return <div className={styles.time} title={dates}>
    <span>{now < term.start ? "Starts " + duration(term.start - now, false) : duration(term.elapsed) + " elapsed"}</span>
    <progress aria-label="Schedule elapsed" max={100} value={term.percent} />
    <span><b>{duration(remaining)} left</b> / {duration(term.total)}</span>
  </div>;
}

export function VestingList({ rows, now, wallet, hidden = false, onCoin = false }: Readonly<{
  rows: readonly DirectoryRow[]; now: bigint; wallet: string | null; hidden?: boolean; onCoin?: boolean;
}>) {
  const assets = new Set(rows.map(row => row.coin_type));
  return <div className={styles.list}>{rows.map(row => {
    const amounts = directoryAmounts(row, now);
    const claim = payable(row, wallet, now);
    const symbol = coinDisplayAlias(row.coin_type)?.symbol ?? row.coin_symbol ?? row.coin_type.split("::").at(-1);
    const amount = (atoms: bigint | string | undefined) => {
      if (hidden) return HIDDEN_AMOUNT;
      if (atoms === undefined) return "—";
      const n = BigInt(atoms);
      const scale = row.coin_decimals;
      return <span title={formatVestingAmount(n, scale)}>{compactVestingAmount(n, scale)}</span>;
    };
    const state = lockState(row);

    const canceled = row.status === "canceled";
    const next = upcoming(row, now);
    const when = timing(row, now, next);
    const streaming = when === "Streaming";
    const payout = streaming ? null : next;
    const href = vestingPath(row.schedule_id);
    return <article aria-label={`${symbol} · ${state}`} className={styles.row} data-mixed={assets.size > 1} key={row.schedule_id}>
      <div className={styles.asset}>
        {onCoin ? <IntentLink className={styles.symbol} href={href}>
          <LockIcon />{shortAddress(row.schedule_id, 5, 3)}
        </IntentLink> : <IntentLink className={styles.symbol} href={"/vesting?coin=" + encodeURIComponent(row.coin_type)}>
          <CoinMark coin={{ key: row.coin_type, coinType: row.coin_type, iconUrl: row.coin_icon_url }} size={34} />
          {symbol}
        </IntentLink>}
        {!onCoin && assets.size === 1 && <CopyControl size="avatar" value={row.coin_type} aria-label={`Copy ${symbol} coin type`} done="Coin type copied" />}
        <RiskBadge row={row} />
      </div>
      <div className={styles.route}>
        <Wallet address={row.creator} developer={row.developer} wallet={wallet} creator />
        <ScheduleIcon name="send" />
        <Wallet address={row.beneficiary} developer={row.developer} wallet={wallet} />
      </div>
      <dl className={styles.values}>
        <div><dt><ScheduleIcon name="total" />Total</dt><dd>{amount(row.total)}</dd></div>
        <div><dt><LockIcon />Locked</dt><dd>{amount(amounts?.unvested)}</dd></div>
        <div><dt><ScheduleIcon name="paid" />Paid</dt><dd>{amount(row.released)}</dd></div>
        {canceled ? <div><dt><ScheduleIcon name="refund" />Refund</dt><dd>{amount(row.refunded)}</dd></div> :
          <div className={amounts?.releasable ? styles.ready : undefined}>
            <dt><ScheduleIcon name="ready" />Ready</dt><dd>{amount(amounts?.releasable)}</dd>
          </div>}
      </dl>
      <ScheduleTime row={row} now={now} />
      <IntentLink href={href} className={styles.next} title={next && !streaming ? vestingDate(next.time) : undefined}>
        <span><ScheduleIcon name="next" />{payout ? "Next unlock" : "Unlocks"}</span>
        <strong>{next ? when : row.status !== "active" ? "—" : when}</strong>
        {payout && <span>{hidden ? HIDDEN_AMOUNT : <>+{amount(payout.amount)}</>}</span>}
      </IntentLink>
      <div className={styles.action}>
        {claim ? <KitButtonLink size="lg" variant="primary" href={href}>Claim</KitButtonLink> :
          <IconButtonLink size="lg" square tone="raised" prefetch={false} aria-label={`View ${symbol} schedule`} href={href}>
            <ScheduleIcon name="open" />
          </IconButtonLink>}
      </div>
      {assets.size > 1 && <div className={styles.coin}><CopyAddress inline value={row.coin_type} copyLabel="Copy coin type" /></div>}
    </article>;
  })}</div>;
}
