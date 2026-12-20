"use client";

import { useQuery } from "@tanstack/react-query";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import { IntentLink } from "#web/components/blast-ui/NavigationLink.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { ProfileListNote } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { utc } from "#web/components/blast-ui/blocks/profile/WalletResearch.tsx";
import styles from "#web/components/blast-ui/blocks/profile/WalletResearch.module.css";
import { fetchProfileCalls } from "#web/components/social/profile/profile-client.ts";
import { fetchWalletLaunches } from "#web/components/social/profile/wallet-page-client.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { ProfileTheses } from "./ProfileTabs.tsx";

export function WalletLaunches({ address }: Readonly<{ address: string }>) {
  const result = useQuery({
    queryKey: queryKeys.wallets.read(address, "launches"),
    queryFn: ({ signal }) => fetchWalletLaunches(address, signal),
    staleTime: 60_000, retry: false,
  }, useAppQueryClient());
  if (result.isError) return <KitButton onClick={() => void result.refetch()}>Retry launches</KitButton>;
  if (!result.data) return <ProfileListNote>Reading launches…</ProfileListNote>;
  if (!result.data.launches.length) return <ProfileListNote>No indexed Blast launches or presales.</ProfileListNote>;
  return <div className={styles.entries}>
    {result.data.launches.map(item => <IntentLink className={styles.entry} key={item.coin_type} href={coinPagePath(item.coin_type)}>
      <strong>{item.symbol}</strong>
      {item.role === "launcher" ? "Launcher" : "Presale creator · Sale start"} · {utc(item.at_ms ? Number(item.at_ms) : null)}
    </IntentLink>)}
    {result.data.more && <ProfileListNote>Latest 50 shown</ProfileListNote>}
  </div>;
}

export function WalletCalls({ callsign, nowMs }: Readonly<{ callsign: string; nowMs: number }>) {
  const result = useQuery({
    queryKey: queryKeys.profiles.read(callsign, "wallet-calls"),
    queryFn: async ({ signal }) => unwrapApiResult(await fetchProfileCalls(callsign, signal)),
    retry: false, gcTime: 0,
  }, useAppQueryClient());
  if (result.isError) return <KitButton onClick={() => void result.refetch()}>Retry calls</KitButton>;
  if (!result.data) return <ProfileListNote>Reading public calls…</ProfileListNote>;
  return <div className={styles.entries}>
    <p className={styles.note}>Public account · @{callsign} · All wallets</p>
    {result.data.calls.length === 0 && <p className={styles.note}>No public presale calls.</p>}
    {result.data.calls.map(call => <article key={call.presale.presale_id} className={styles.entry}>
      <IntentLink href={presalePath(call.presale.presale_id)}><strong>{call.presale.symbol}</strong></IntentLink>
      <span>Last commitment · {utc(call.last_commit_ms)}</span>
      {call.why && <span>{call.why}</span>}
      <span>Entry {call.entry_price_usd === null ? "—" : "$" + call.entry_price_usd} · Latest {call.price_usd === null ? "—" : "$" + call.price_usd} · {call.multiple === null ? "—" : call.multiple + "×"}</span>
    </article>)}
    <ProfileTheses callsign={callsign} nowMs={nowMs} own={false} />
  </div>;
}
