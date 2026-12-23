"use client";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { AmountUnit } from "#web/components/blast-ui/blocks/coin/AmountUnit.tsx";
import { BoltIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";

import Link from "next/link";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { CreatorEarningsSkeleton } from "./CreatorEarningsSkeleton";
import type { ReactNode } from "react";
import { Tooltip, TooltipSurface } from "#web/components/blast-ui/Tooltip.tsx";
import { Popover, PopoverSurface } from "#web/components/blast-ui/Popover.tsx";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import type {
  CreatorEarning,
  CreatorVesting,
} from "@blast/core/web/contracts/creator-earnings.ts";
import { ClaimButton } from "#web/components/social/claim/ClaimButton.tsx";
import type { ClaimTarget } from "../claim/claims";
import type { Claims } from "../claim/use-claims";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import type { CreatorEarningsRead } from "./use-creator-earnings";
import { earningAmount } from "./earning-amount";
import styles from "./CreatorEarnings.module.css";
import { useHasClaimsTally } from "#web/components/blast-ui/blocks/profile/ClaimsSection.tsx";

function collectionReceipt(row: CreatorEarning): string {
  return `${row.received.meme}:${row.received.quote}`;
}

export function creatorTarget(row: CreatorEarning, kind: "collect_fees" | "claim_residuals"): ClaimTarget {
  return {
    key: `${kind}:${row.vault_id}`,
    kind,
    presaleId: row.presale_id,
    vaultId: row.vault_id,
    ...(kind === "collect_fees" ? { collection: { received: collectionReceipt(row) } } : {}),
    done: {
      title: kind === "collect_fees" ? "Creator fees claimed" : "Launch leftovers claimed",
      sub: `${row.name} · now in your wallet`,
    },
  };
}

/** A creator's vested allocation, claimed in place. */
export const allocationTarget = (row: CreatorVesting): ClaimTarget => ({
  key: `vesting:${row.schedule_id}`,
  kind: "claim_vesting",
  presaleId: row.presale_id,
  scheduleId: row.schedule_id,
  vesting: { claimed: row.claimed, claimable: row.claimable },
  done: { title: `Claimed your ${row.symbol}`, sub: `${row.name} · now in your wallet` },
});

/** The quotes Blast has logos for, by the symbol the earnings read carries. */
export const PAY_COIN_TYPES: Readonly<Record<string, string>> = { SUI: SUI_COIN_TYPE, USDC: USDC_COIN_TYPE };

function Amounts({
  amounts,
  row,
  hidden,
  estimated = false,
}: Readonly<{
  amounts: { meme: string; quote: string };
  row: CreatorEarning;
  hidden: boolean;
  estimated?: boolean;
}>) {
  return (
    <span className={styles.amounts}>
      <span className="num">
        <span className={styles.quantity}>
          {hidden ? "••••" : earningAmount(amounts.meme, estimated)}
        </span>
        <AmountUnit unit={{ id: row.presale_id, symbol: row.symbol, iconUrl: row.icon_url || null }} />
      </span>
      <span className="num">
        <span className={styles.quantity}>
          {hidden ? "••••" : earningAmount(amounts.quote, estimated)}
        </span>
        <AmountUnit unit={{ id: row.quote_symbol, symbol: row.quote_symbol, coinType: PAY_COIN_TYPES[row.quote_symbol] }} />
      </span>
    </span>
  );
}

function EarningsAction({
  claims,
  target,
  label,
  ariaLabel,
  disabled = false,
}: Readonly<{
  claims: Claims;
  target: ClaimTarget;
  label: string;
  ariaLabel: string;
  disabled?: boolean;
}>) {
  const view = claims.view(target.key, target.vesting?.claimed, target.collection?.received);
  return (
    <div className={styles.control}>
      <div aria-live="polite">
        <ClaimButton
          ariaLabel={ariaLabel}
          claims={claims}
          disabled={disabled}
          keepVisible={target.kind === "collect_fees"}
          label={label}
          small
          target={target}
        />
      </div>
      {view.state === "failed" ? (
        <p className={styles.refusal} role="alert">
          {view.message}
        </p>
      ) : null}
    </div>
  );
}

function EarningRow({
  label,
  amount,
  children,
}: Readonly<{ label: ReactNode; amount: ReactNode; children?: ReactNode }>) {
  return (
    <div className={styles.action}>
      <span className={styles.label}>{label}</span>
      <div className={styles.value}>{amount}</div>
      {children}
    </div>
  );
}

function TradingFeeHelp({ symbol }: Readonly<{ symbol: string }>) {
  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={`${symbol} trading fee estimate help`}
        className={styles.feeHelp}
      >
        Trading fees
      </Popover.Trigger>
      <PopoverSurface
        positioner={{ sideOffset: 6, collisionPadding: 12, className: styles.tooltipLayer }}
        popup={{ className: styles.helpPopup }}
      >
            <Popover.Title className={styles.helpTitle}>Trading fee estimate</Popover.Title>
            <Popover.Description className={styles.helpDescription}>
              Amounts estimate your wallet’s share of collectible fees in each token. Final amounts
              may change before collection.
            </Popover.Description>
          </PopoverSurface>
    </Popover.Root>
  );
}

function Earning({
  row,
  claims,
  hidden,
}: Readonly<{ row: CreatorEarning; claims: Claims; hidden: boolean }>) {
  return (
    <div className={styles.earning}>
      <Link className={styles.name} href={presalePath(row.presale_id)}>
        <CoinMark
          coin={{ key: row.presale_id, iconUrl: row.icon_url, round: false, symbol: row.symbol }}
          size={40}
        />
        <span>
          <b>{row.name}</b>
          <span>{row.symbol}</span>
        </span>
      </Link>
      <div className={styles.rows}>
        <EarningRow
          label={<TradingFeeHelp symbol={row.symbol} />}
          amount={
            row.collect ? (
              <Amounts amounts={row.collect} row={row} hidden={hidden} estimated />
            ) : row.collection_status === "empty" ? (
              <Amounts amounts={{ meme: "0", quote: "0" }} row={row} hidden={hidden} />
            ) : (
              <span className={styles.localState}>
                {row.collection_status === "unavailable" ? "Fees unavailable" : "Not eligible"}
              </span>
            )
          }
        >
          <EarningsAction
            ariaLabel={`Claim ${row.symbol} trading fees`}
            claims={claims}
            disabled={!row.collect || row.collection_status !== "ready"}
            label="Claim"
            target={creatorTarget(row, "collect_fees")}
          />
        </EarningRow>
        {row.residuals ? (
          <EarningRow label="Launch leftovers" amount={<Amounts amounts={row.residuals} row={row} hidden={hidden} />}>
            <EarningsAction
              ariaLabel={`Claim ${row.symbol} launch leftovers`}
              claims={claims}
              label="Claim"
              target={creatorTarget(row, "claim_residuals")}
            />
          </EarningRow>
        ) : null}
      </div>
    </div>
  );
}

function Allocation({
  row,
  claims,
  hidden,
}: Readonly<{ row: CreatorVesting; claims: Claims; hidden: boolean }>) {
  const target = allocationTarget(row);
  return (
    <div className={styles.earning}>
      <Link className={styles.allocation} href={presalePath(row.presale_id)}>
        <b>{row.name}</b>
        <span>Vested creator allocation</span>
      </Link>
      <div className={styles.rows}>
        <EarningRow
          label="Available to claim"
          amount={
            <span className="num">
              {hidden ? "••••" : earningAmount(row.claimable, true)} {row.symbol}
            </span>
          }
        >
          {/[1-9]/.test(row.claimable) ? (
            <EarningsAction
              ariaLabel={`Claim ${row.symbol} vested allocation`}
              claims={claims}
              label="Claim vested"
              target={target}
            />
          ) : (
            <span className={styles.localState}>Vesting</span>
          )}
        </EarningRow>
      </div>
    </div>
  );
}

function Refresh({ read }: Readonly<{ read: CreatorEarningsRead }>) {
  const busy = read.status === "loading" || read.refreshing;
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        aria-busy={busy || undefined}
        aria-disabled={busy || undefined}
        aria-label={busy ? "Refreshing creator earnings" : "Refresh creator earnings"}
        className={styles.refresh}
        onClick={() => {
          if (!busy) read.retry();
        }}
        render={<button type="button" />}
      >
        {busy ? (
          <SkeletonText>↻</SkeletonText>
        ) : (
          <svg
            aria-hidden="true"
            fill="none"
            height="18"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.7"
            viewBox="0 0 24 24"
            width="18"
          >
            <path d="M20 7v5h-5M4 17v-5h5" />
            <path d="M6.1 7a7 7 0 0 1 11.6-1L20 9M4 15l2.3 3A7 7 0 0 0 17.9 17" />
          </svg>
        )}
      </Tooltip.Trigger>
      <TooltipSurface
        positioner={{ sideOffset: 4, collisionPadding: 12, className: styles.tooltipLayer }}
        popup={{ className: styles.tooltip }}
      >Refresh earnings</TooltipSurface>
    </Tooltip.Root>
  );
}

function EarningsHeader({ read, embedded }: Readonly<{ read: CreatorEarningsRead; embedded: boolean }>) {
  return (
    <div className={styles.header}>
      {embedded ? <span /> : <h3>Creator earnings</h3>}
      <span className="sr-only" role="status">
        {read.refreshing ? "Updating…" : ""}
      </span>
      <Refresh read={read} />
    </div>
  );
}

export function CreatorEarnings({
  read,
  claims,
  hidden,
}: Readonly<{ read: CreatorEarningsRead; claims: Claims; hidden: boolean }>) {
  // Inside Claims, the section's header names it, so no card or title of its own.
  const embedded = useHasClaimsTally();
  return (
    <section aria-label="Creator earnings" className={embedded ? styles.embedded : styles.section}>
      <EarningsHeader embedded={embedded} read={read} />
      {read.status === "loading" ? <CreatorEarningsSkeleton /> : null}
      {read.status === "ready" && read.refreshFailed ? (
        <p className={styles.note} role="alert">
          Couldn’t refresh. Showing the last known amounts. Try refreshing again.
        </p>
      ) : null}
      {read.status === "error" ? (
        <EmptyState action={<KitButton onClick={read.retry}>Try again</KitButton>} role="alert" title="Creator earnings could not load">
          {read.error}
        </EmptyState>
      ) : null}
      {read.status === "ready" ? (
        <>
          {read.earnings.length === 0 && read.vestings.length === 0 ? (
            <EmptyState icon={<BoltIcon />} title="No creator earnings yet" />
          ) : null}
          {read.earnings.map((row) => (
            <Earning claims={claims} hidden={hidden} key={row.vault_id} row={row} />
          ))}
          {read.vestings.map((row) => (
            <Allocation claims={claims} hidden={hidden} key={row.schedule_id} row={row} />
          ))}
          {read.loadingMore ? <CreatorEarningsSkeleton /> : null}
          {read.more ? (
            <KitButton
              block
              className={styles.more}
              loading={read.loadingMore}
              loadingLabel="Loading more"
              onClick={read.loadMore}
            >
              Load more
            </KitButton>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
