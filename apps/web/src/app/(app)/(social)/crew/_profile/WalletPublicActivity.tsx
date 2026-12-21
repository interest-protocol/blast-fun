"use client";

import { useQuery } from "@tanstack/react-query";
import { px } from "@blast/core/web/format.ts";
import { callRow } from "#web/components/blast-ui/blocks/profile/presale-row-model.ts";
import profile from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { ActivityError, EmptyActivity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { IntentLink } from "#web/components/blast-ui/NavigationLink.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { PresaleHeader, PresaleListSkeleton, PresaleRow } from "#web/components/blast-ui/blocks/profile/PresaleRows.tsx";
import list from "#web/components/blast-ui/blocks/profile/HistoryRow.module.css";
import { receiptDay, utc } from "#web/components/blast-ui/blocks/profile/wallet-research.ts";
import styles from "#web/components/blast-ui/blocks/profile/WalletResearch.module.css";
import { profileCallsQuery } from "#web/components/social/queries.ts";
import { fetchWalletLaunches } from "#web/components/social/profile/wallet-page-client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { ProfileTheses } from "./ProfileTheses.tsx";

export function WalletLaunches({ address, bondingOnly }: Readonly<{ address: string; bondingOnly?: boolean }>) {
  const result = useQuery({
    queryKey: queryKeys.wallets.read(address, "launches"),
    queryFn: ({ signal }) => fetchWalletLaunches(address, signal),
    staleTime: 60_000, retry: false,
  }, useAppQueryClient());
  if (result.isError) return <ActivityError title="Launches could not load" retry={() => void result.refetch()} />;
  if (!result.data) return <PresaleListSkeleton label="Loading launches" />;
  const { launches, more } = result.data;
  const groups = [
    { title: "Bonding curve", role: "launcher" },
    { title: "Presales", role: "presale_creator" },
  ];
  if (!bondingOnly && !launches.length && !more) return <EmptyActivity title="No launches yet" />;
  return <>
    {groups.slice(0, bondingOnly ? 1 : 2).map(group => {
      const rows = launches.filter(item => item.role === group.role);
      if (!rows.length) return bondingOnly
        ? <EmptyActivity key={group.role} title={more ? "No bonding curve launches in the latest 50" : "No bonding curve launches"} />
        : null;
      return <section key={group.role}>
        <PresaleHeader title={group.title} detail="Launched · UTC" />
        {rows.map(item => <IntentLink key={item.coin_type} className={list.row} href={coinPagePath(item.coin_type)}>
          <CoinMark size={32} showInitial coin={{ key: item.coin_type, symbol: item.symbol, iconUrl: null }} />
          <span className={list.name}><b>{item.symbol}</b></span>
          <ActivityTime at={item.at_ms ? Number(item.at_ms) : NaN} />
        </IntentLink>)}
      </section>;
    })}
    {more && <p className={styles.note}>Latest 50 shown</p>}
  </>;
}

function ActivityTime({ at }: Readonly<{ at: number }>) {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return <span role="img" aria-label="Time unavailable">—</span>;
  return <time title={utc(at)} dateTime={date.toISOString()}>
    {receiptDay(at)} · {utc(at).slice(11, 16)}
  </time>;
}

export function WalletCalls({ callsign, nowMs, showScope }: Readonly<{ callsign: string; nowMs: number; showScope?: boolean }>) {
  const result = useQuery({ ...profileCallsQuery(callsign), retry: false }, useAppQueryClient());
  const calls = result.data?.calls;
  return <>
    {showScope && <p className={styles.note}>@{callsign} · All wallets</p>}
    {result.isError ? <ActivityError title="Calls could not load" retry={() => void result.refetch()} />
      : !calls ? <PresaleListSkeleton label="Loading public calls" />
      : calls.length > 0 && <section aria-label={`Presale calls by @${callsign}`}>
        <PresaleHeader title="Presale calls · UTC" detail="Result" />
        {calls.map(call => {
          const row = callRow(call);
          const entry = call.entry_price_usd;
          const latest = call.price_usd;
          return <PresaleRow key={row.presale.presale_id} presale={row.presale} why={row.why}
            sub={<>{row.presale.symbol} · <ActivityTime at={call.last_commit_ms} /></>}
            value={<>
              {row.result ? <b className={profile[row.result.tone]}>{row.result.text}</b> : <b>{row.status.label}</b>}
              {(entry !== null || latest !== null) && <span title={`Entry ${entry ?? "—"} · Latest ${latest ?? "—"} USD`}>
                {entry === null ? "—" : px(Number(entry))} → {latest === null ? "—" : px(Number(latest))}
              </span>}
            </>} />;
        })}
      </section>}
    <ProfileTheses callsign={callsign} nowMs={nowMs} own={false} emptyTitle={result.isSuccess && !calls?.length && "No calls yet"} />
  </>;
}
