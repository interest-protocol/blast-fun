"use client";

import { useQuery } from "@tanstack/react-query";
import { px } from "@blast/core/web/format.ts";
import { callRow } from "#web/components/blast-ui/blocks/profile/presale-row-model.ts";
import profile from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import { IntentLink } from "#web/components/blast-ui/NavigationLink.tsx";
import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { CoinVerifiedMark } from "#web/components/blast-ui/CoinVerifiedMark.tsx";
import { PresaleMark } from "#web/components/blast-ui/blocks/profile/PresaleRows.tsx";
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
  if (result.isError) return <KitButton onClick={() => void result.refetch()}>Retry launches</KitButton>;
  if (!result.data) return <SkeletonRows label="Loading launches" count={3} />;
  const { launches, more } = result.data;
  const groups = [
    { title: "Bonding curve", role: "launcher", empty: "No bonding curve launches" },
    { title: "Presales", role: "presale_creator", empty: "No presales" },
  ];
  return <div className={styles.launches}>
    {groups.slice(0, bondingOnly ? 1 : 2).map(group => {
      const rows = launches.filter(item => item.role === group.role);
      return <section key={group.role}>
        <h3>{group.title}</h3>
        {rows.length === 0 && <EmptyState compact title={more ? "None in latest 50" : group.empty} />}
        {rows.map(item => <IntentLink className={profile.prow} key={item.coin_type} href={coinPagePath(item.coin_type)}>
          <CoinMark size={40} showInitial coin={{ key: item.coin_type, symbol: item.symbol, iconUrl: null }} />
          <span className={profile.t}>
            <b>{item.symbol}</b>
            <span>{item.at_ms ? utc(Number(item.at_ms)) : "—"}</span>
          </span>
        </IntentLink>)}
      </section>;
    })}
    {more && <p className={styles.note}>Latest 50 shown</p>}
  </div>;
}

export function WalletCalls({ callsign, nowMs, showScope }: Readonly<{ callsign: string; nowMs: number; showScope?: boolean }>) {
  return <div className={styles.entries}>
    {showScope && <p className={styles.note}>@{callsign} · All wallets</p>}
    <PresaleCalls callsign={callsign} />
    <ProfileTheses callsign={callsign} nowMs={nowMs} own={false} />
  </div>;
}

function PresaleCalls({ callsign }: Readonly<{ callsign: string }>) {
  const result = useQuery({
    ...profileCallsQuery(callsign),
    retry: false,
  }, useAppQueryClient());
  if (result.isError) return <KitButton onClick={() => void result.refetch()}>Retry calls</KitButton>;
  if (!result.data) return <SkeletonRows label="Loading public calls" count={3} />;
  if (!result.data.calls.length) return null;
  return <section aria-label={`Presale calls by @${callsign}`}>
    {result.data.calls.map(call => {
      const row = callRow(call);
      const entry = call.entry_price_usd;
      const latest = call.price_usd;
      return <IntentLink key={call.presale.presale_id} className={profile.prow} href={presalePath(call.presale.presale_id)}>
        <PresaleMark presale={call.presale} />
        <span className={profile.t}>
          <span className={profile.named}><b>{call.presale.symbol}</b>{call.presale.verified_team && <CoinVerifiedMark />}</span>
          <span><time title={utc(call.last_commit_ms)} dateTime={new Date(call.last_commit_ms).toISOString()}>
            {receiptDay(call.last_commit_ms)} · {utc(call.last_commit_ms).slice(11, 16)} UTC
          </time></span>
          {row.why && <span className={profile.why} title={row.why}>{row.why}</span>}
        </span>
        <span className={profile.v}>
          {row.result ? <b className={profile[row.result.tone]}>{row.result.text}</b> : <b>{row.status.label}</b>}
          {(entry !== null || latest !== null) && <span title={`Entry ${entry ?? "—"} · Latest ${latest ?? "—"} USD`}>
            {entry === null ? "—" : px(Number(entry))} → {latest === null ? "—" : px(Number(latest))}
          </span>}
        </span>
      </IntentLink>;
    })}
  </section>;
}
