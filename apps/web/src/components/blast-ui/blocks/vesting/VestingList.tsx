import { HIDDEN_AMOUNT, shortAddress } from "@blast/core/web/format.ts";
import { coinDisplayAlias } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { formatVestingAmount, vestingPath } from "@blast/core/modules/vesting/model.ts";
import { compactVestingAmount, listVestingAmount } from "#web/lib/vesting/amount-display.ts";
import { directoryAmounts, duration, lockState, payable, timeline, timing, upcoming, type DirectoryRow } from "#web/lib/vesting/directory.ts";
import { releaseDate } from "#web/lib/vesting/discovery.ts";
import { vestingDate } from "#web/lib/vesting/schedule-display.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { CopyControl } from "../../kit/CopyControl.tsx";
import { CopyAddress } from "../../CopyAddress.tsx";
import { SkeletonBox, SkeletonRows, SkeletonText } from "../../Skeleton.tsx";
import { KitButtonLink } from "../../kit/KitButton.tsx";
import { IconButtonLink } from "../../kit/IconButton.tsx";
import { LockIcon, ScheduleIcon } from "../../Icons.tsx";
import { Tag } from "../../kit/Tag.tsx";
import { IntentLink } from "../../NavigationLink.tsx";
import { ScheduleBadge } from "./ScheduleBadge.tsx";
import styles from "./VestingList.module.css";

const badges = { Irrevocable: "firm", Cancelable: "risk", Canceled: "canceled", "Paid out": "paid" } as const;

export function RiskBadge({ row }: Readonly<{ row: DirectoryRow }>) {
  const state = lockState(row);
  return <ScheduleBadge state={badges[state]}>{state}</ScheduleBadge>;
}

function Wallet({ address, developer, wallet, creator, name, self }: Readonly<{
  address: string | null; developer?: string | null; wallet: string | null; creator?: boolean; name?: string; self?: boolean;
}>) {
  if (!address) return <span role="img" aria-label="Unknown creator">—</span>;
  const dev = address === developer;
  const role = self ? "creator and recipient" : creator ? "creator" : "recipient";
  return <span className={styles.wallet}>
    {dev && <Tag variant="live">DEV</Tag>}
    <CopyAddress inline name={wallet === address ? "You" : name ?? shortAddress(address, 4, 3)}
      value={address} copyLabel={`Copy ${dev ? "developer " : ""}${role} address${name ? " · " + address : ""}`} />
    {self && <Tag>Self</Tag>}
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

type RowProps = Readonly<{ row: DirectoryRow; now: bigint; hidden: boolean; explore: boolean; href: string }>;

function NextUnlock({ row, now, hidden, explore, href }: RowProps) {
  const next = upcoming(row, now);
  const when = timing(row, now, next);
  const payout = when === "Streaming" ? null : next;
  const title = payout ? vestingDate(payout.time) : undefined;
  const amount = payout && row.coin_decimals !== null && (hidden ? HIDDEN_AMOUNT :
    <span title={formatVestingAmount(payout.amount, row.coin_decimals)}>+{compactVestingAmount(payout.amount, row.coin_decimals)}</span>);
  if (explore) return <div className={styles.next} title={title}>
    {payout && <>
      <span><ScheduleIcon name="next" />{releaseDate(payout.time, now)}</span>
      {amount && <b>{amount}</b>}
    </>}
    <strong>{when}</strong>
  </div>;
  return <IntentLink href={href} className={styles.next} title={title}>
    <span><ScheduleIcon name="next" />{payout ? "Next unlock" : "Unlocks"}</span>
    <strong>{next || row.status === "active" ? when : "—"}</strong>
    {amount && <span>{amount}</span>}
  </IntentLink>;
}

function ScheduleAction({ claim, href, symbol, explore }: Readonly<{
  claim: boolean; href: string; symbol: string | undefined; explore: boolean;
}>) {
  if (claim) return <KitButtonLink variant="primary" href={href}>Claim</KitButtonLink>;
  if (explore) return <ScheduleIcon name="open" />;
  return <IconButtonLink square tone="matte" prefetch={false} aria-label={`View ${symbol} schedule`} href={href}>
    <ScheduleIcon name="open" />
  </IconButtonLink>;
}

export function VestingList({ rows, now, wallet, hidden = false, onCoin = false, explore = false, observe, name }: Readonly<{
  rows: readonly DirectoryRow[] | undefined; now: bigint; wallet: string | null; hidden?: boolean; onCoin?: boolean; explore?: boolean;
  observe?: (node: HTMLElement | null) => void | (() => void);
  name?: (row: DirectoryRow, address: string) => string | undefined;
}>) {
  if (!rows) return <div className={styles.list} data-explore={explore || undefined} data-pending="">
    <SkeletonRows label="Loading vestings" count={3} rowClassName={styles.row}>
      <div className={styles.asset}>
        <SkeletonBox className={styles.pendingCoin} />
        <SkeletonText>Coin schedule</SkeletonText>
      </div>
      <div className={styles.route}><SkeletonText>Creator and recipient</SkeletonText></div>
      <dl className={styles.values}>
        {["Total", "Locked", "Paid", "Ready"].map(label => <div key={label}>
          <dt><SkeletonText>{label}</SkeletonText></dt><dd><SkeletonText>Amount</SkeletonText></dd>
        </div>)}
      </dl>
      <div className={styles.time}><SkeletonText>Schedule progress</SkeletonText></div>
      <div className={styles.next}><SkeletonText>Next unlock</SkeletonText></div>
    </SkeletonRows>
  </div>;
  const assets = new Set(rows.map(row => row.coin_type));
  return <div className={styles.list} data-explore={explore || undefined} data-on-coin={onCoin || undefined}>{rows.map(row => {
    const amounts = directoryAmounts(row, now);
    const claim = payable(row, wallet, now);
    const symbol = coinDisplayAlias(row.coin_type)?.symbol ?? row.coin_symbol ?? row.coin_type.split("::").at(-1);
    const amount = (atoms: bigint | string | undefined) => {
      if (hidden) return HIDDEN_AMOUNT;
      if (atoms === undefined) return "—";
      const n = BigInt(atoms);
      const scale = row.coin_decimals;
      return <span title={scale === null ? undefined : formatVestingAmount(n, scale)}>{listVestingAmount(n, scale)}</span>;
    };
    const state = lockState(row);

    const canceled = row.status === "canceled";
    const href = vestingPath(row.schedule_id);
    const self = explore && row.creator === row.beneficiary;
    const schedule = <article ref={observe} data-stat={observe ? row.schedule_id : undefined} aria-label={`${symbol} · ${state}`} className={styles.row} data-mixed={!explore && assets.size > 1} key={row.schedule_id}>
      <div className={styles.asset}>
        <IntentLink className={styles.symbol}
          aria-label={explore ? `View ${symbol} schedule ${shortAddress(row.schedule_id, 5, 4)}` : undefined}
          href={onCoin || explore ? href : "/vesting?coin=" + encodeURIComponent(row.coin_type)}>
          <CoinMark coin={{ key: row.coin_type, symbol, iconUrl: row.coin_icon_url }} size={32} />
          {onCoin ? shortAddress(row.schedule_id, 5, 3) : <span className={styles.symbolName} title={symbol}>{symbol}</span>}
        </IntentLink>
        {!onCoin && (explore || assets.size === 1) && <CopyControl size="avatar" value={row.coin_type} aria-label={`Copy ${symbol} coin type`} done="Coin type copied" />}
        <RiskBadge row={row} />
      </div>
      <div className={styles.route}>
        <Wallet address={row.creator} developer={row.developer} wallet={wallet} creator self={self}
          name={row.creator ? name?.(row, row.creator) : undefined} />
        {!self && <>
          <ScheduleIcon name="send" />
          <Wallet address={row.beneficiary} developer={row.developer} wallet={wallet} name={name?.(row, row.beneficiary)} />
        </>}
      </div>
      <dl className={styles.values} data-atoms={row.coin_decimals === null || undefined}>
        <div><dt><ScheduleIcon name="total" />Total</dt><dd>{amount(row.total)}</dd></div>
        <div><dt><LockIcon />Locked</dt><dd>{amount(amounts?.unvested)}</dd></div>
        <div><dt><ScheduleIcon name="paid" />Paid</dt><dd>{amount(row.released)}</dd></div>
        {canceled ? <div><dt><ScheduleIcon name="refund" />Refund</dt><dd>{amount(row.refunded)}</dd></div> :
          <div className={amounts?.releasable ? styles.ready : undefined}>
            <dt><ScheduleIcon name="ready" />Ready</dt><dd>{amount(amounts?.releasable)}</dd>
          </div>}
      </dl>
      <ScheduleTime row={row} now={now} />
      <NextUnlock row={row} now={now} hidden={hidden} explore={explore} href={href} />
      <div className={styles.action}><ScheduleAction claim={claim} href={href} symbol={symbol} explore={explore} /></div>
      {!explore && assets.size > 1 && <div className={styles.coin}><CopyAddress inline value={row.coin_type} copyLabel="Copy coin type" /></div>}
    </article>;
    // Each cell answers to its own width, so on a wide screen two schedules stand side by side in the shape of a tablet's.
    return explore ? <div className={styles.cell} key={row.schedule_id}>{schedule}</div> : schedule;
  })}</div>;
}
