"use client";

import type { ReactNode } from "react";
import { cents, HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { CoinRow } from "#web/components/blast-ui/CoinRow.tsx";
import { DataList, MissingRows, type DataListProps } from "#web/components/blast-ui/DataList.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { WalletIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { shortUsd } from "#web/components/social/app-home/wallet/wallet-model.ts";
import { ContinueSetup, SignInLink } from "#web/components/social/SignInGate.tsx";
import type { ToDo } from "#web/components/social/signals/signals-model.ts";
import styles from "./Claims.module.css";

/** What the page knows: `rows` pay now, `rights` are a new coin's creator rights, `elsewhere` waits in another linked wallet. */
export type ClaimsPage = Readonly<{
  rows: readonly ToDo[];
  rights: readonly ToDo[];
  elsewhere: readonly ToDo[];
  pending: boolean;
  /** A read did not answer: there may be more than the rows say. */
  failed: boolean;
  retry: () => void;
  more: (() => void) | null;
  loadingMore: boolean;
}>;

export type ClaimsMode = "loading" | "visitor" | "no-account" | "ready";

type ClaimsViewProps = Readonly<{
  mode: ClaimsMode;
  page: ClaimsPage;
  hidden: boolean;
  /** The row's one button. */
  act: (row: ToDo) => ReactNode;
  /** Holder rewards, which pay themselves. */
  children?: ReactNode;
}>;

const PENDING_ROWS = 3;
/** To the cent, as money a reader is owed, and short from $1M so the row keeps its name. "$41.20+" when part of it has no price, nothing when none of it has. */
const worthOf = (usd: number | null, floor = false) => usd ? `${usd >= 1_000_000 ? shortUsd(usd) : cents(usd)}${floor ? "+" : ""}` : "";
const sumOf = (rows: readonly ToDo[]) => worthOf(rows.reduce((sum, { usd }) => sum + (usd ?? 0), 0), rows.some(({ floor }) => floor));
const keyOf = ({ key }: ToDo) => key;

/** A claim with a price shows its dollars over its coins. Without one, what it holds is its second line. */
function ClaimRow({ row, hidden, action }: Readonly<{ row: ToDo; hidden: boolean; action?: ReactNode }>) {
  const { mark, name, detail, href } = row;
  const worth = worthOf(row.usd, row.floor);
  const sub = worth || hidden ? name : `${name} · ${detail}`;
  return <CoinRow action={action} coin={{ type: mark.coinType, symbol: mark.symbol, icon: mark.icon, key: mark.key }} href={href} label={`${mark.symbol}, ${name}`}
    note={worth && !hidden && !detail.startsWith("$") ? detail : undefined} sub={sub} value={hidden ? HIDDEN_AMOUNT : worth} />;
}

function Total({ rows, hidden, partial }: Readonly<{ rows: readonly ToDo[]; hidden: boolean; /** Some claims are not read yet. */ partial: boolean }>) {
  // Without one price there is no sum to say, only how many wait.
  const sum = hidden ? HIDDEN_AMOUNT : sumOf(rows) || String(rows.length);
  return <p aria-live="polite" className={styles.total}><b>{sum}</b> to claim{partial ? " so far" : ""}</p>;
}

function More({ page }: Readonly<{ page: ClaimsPage }>) {
  if (page.failed) return <MissingRows text="Some claims couldn’t load." retry={page.retry} />;
  return page.more ? <KitButton loading={page.loadingMore} loadingLabel="Loading more claims" onClick={page.more}>Load more</KitButton> : null;
}

/** With no row: nothing waits, or nobody knows. A failed read is never "nothing". */
function NoClaims({ page }: Readonly<{ page: ClaimsPage }>) {
  return page.failed
    ? <EmptyState action={<KitButton size="sm" onClick={page.retry}>Try again</KitButton>} framed role="alert" title="Your claims couldn’t load" />
    : <EmptyState framed icon={<WalletIcon />} title="Nothing to claim right now" />;
}

/**
 * Claims in one second: what waits in dollars, then one row and one Claim for each thing that pays.
 * A new coin's creator rights pay nothing yet, so they come after. A group with nothing in it is not there.
 */
export function ClaimsView({ mode, page, hidden, act, children }: ClaimsViewProps) {
  if (mode === "visitor") return <EmptyState action={<SignInLink />} framed icon={<WalletIcon />} title="Sign in to see your claims" />;
  if (mode === "no-account") return <EmptyState action={<ContinueSetup />} framed icon={<WalletIcon />} title="Finish setting up your account" />;
  if (mode === "loading" || page.pending) return <div className={styles.page}>
    <p aria-hidden="true" className={styles.total}><b><SkeletonText>$000.00</SkeletonText></b></p>
    <Ready items={[]} pending row={() => null} />
  </div>;
  return <div className={styles.page}><Groups act={act} hidden={hidden} page={page} />{children}</div>;
}

const Ready = (props: Pick<DataListProps<ToDo>, "items" | "row" | "end" | "pending">) =>
  <DataList {...props} action="word" columns={["Ready", "Value"]} itemKey={keyOf} label="Claims" short={PENDING_ROWS} />;

function Groups({ page, hidden, act }: Pick<ClaimsViewProps, "page" | "hidden" | "act">) {
  const { rights, elsewhere } = page;
  const rightKeys = new Set(rights.map(keyOf));
  const paying = page.rows.filter(({ key }) => !rightKeys.has(key));
  // What is missing is said once, under the first group there is.
  const end = page.failed || page.more ? <More page={page} /> : undefined;
  return <>
    {paying.length ? <Total hidden={hidden} partial={end !== undefined} rows={paying} /> : null}
    {paying.length ? <Ready end={end} items={paying} row={item => <ClaimRow action={act(item)} hidden={hidden} row={item} />} /> : null}
    {rights.length ? <DataList action="word" columns={["Creator rights", ""]} end={paying.length ? undefined : end} itemKey={keyOf} items={rights}
      label="Creator rights" row={item => <RightsRow action={act(item)} row={item} />} short={PENDING_ROWS} /> : null}
    {paying.length || rights.length ? null : <NoClaims page={page} />}
    {elsewhere.length ? <DataList columns={["In your other wallets", "Value"]} itemKey={keyOf} items={elsewhere}
      label="In your other wallets" row={item => <ClaimRow hidden={hidden} row={item} />} short={PENDING_ROWS} /> : null}
  </>;
}

function RightsRow({ row: { mark, detail, href }, action }: Readonly<{ row: ToDo; action: ReactNode }>) {
  return <CoinRow action={action} coin={{ type: mark.coinType, symbol: mark.symbol, icon: mark.icon, key: mark.key }} href={href} label={`${mark.symbol}, creator rights`} sub={detail} />;
}
