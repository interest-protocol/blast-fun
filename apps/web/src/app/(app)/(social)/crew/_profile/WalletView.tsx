"use client";

import { useQuery } from "@tanstack/react-query";

import { shortAddress } from "@blast/core/web/format.ts";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import type { SocialWalletPage } from "@blast/core/web/contracts/wallet-page.ts";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { ProfileBoard, ProfileIdentity, ProfileListNote, ProfileSections, ProfileSectionTitle } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { ProfileRecordCard } from "#web/components/blast-ui/blocks/profile/ProfileRecordCard.tsx";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { useWalletExplorer } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { walletPageQuery } from "#web/components/social/profile/wallet-page-client.ts";
import { useAmountsHidden } from "#web/components/social/profile/use-profile-data.ts";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { PublicError } from "#web/lib/errors.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { loadableOf, type Loadable } from "#web/lib/query/seed.ts";

import { PrivateNote } from "./ProfileScreen.tsx";
import { WalletTrades } from "./ProfileTrades.tsx";

/** The title already reads the short address, so the byline is the action: copy it in full, or open it on the viewer’s explorer. */
function WalletByline({ address }: Readonly<{ address: string }>) {
  const explorer = useWalletExplorer(address);
  return <>
    <CopyAddress value={address} name="Copy address" copyLabel="Copies the full wallet address" inline />
    {explorer ? <TransactionLink href={explorer.url} label={explorer.label} /> : null}
  </>;
}

/** A wallet a public account names: its figures live on that profile, under that account's own settings. */
function OwnedNote({ callsign }: Readonly<{ callsign: string }>) {
  return <ProfileListNote>
    This wallet belongs to @{callsign}.{" "}
    <KitButtonLink href={`/@${callsign}`} size="sm" variant="text">Open profile</KitButtonLink>
  </ProfileListNote>;
}

function isPrivate(error: unknown) {
  return error instanceof PublicError && error.code === "portfolio_private";
}

/** The record and the sales of a wallet no account names. Sales wait for the record, which says whether the wallet is open. */
function WalletRecord({ address, nowMs, page, retry }: Readonly<{ address: string; nowMs: number; page: Loadable<SocialWalletPage>; retry: () => void }>) {
  const hidden = useAmountsHidden();
  const pnl: Loadable<SocialPnl> = page.status !== "ready" ? page
    : page.value.pnl ? { status: "ready", value: page.value.pnl } : { status: "loading" };
  const sales = hidden ? <ProfileListNote>Amounts hidden</ProfileListNote>
    : pnl.status === "ready" ? <WalletTrades address={address} nowMs={nowMs} /> : <ProfileListNote>Reading sales…</ProfileListNote>;
  return <div className={styles.overview}>
    <ProfileRecordCard claimable={null} hidden={hidden} own={false} ownerCallsign={address} pnl={pnl} retry={retry} wallet />
    {page.status === "error" ? null : <>
      <ProfileSections tabs={<ProfileSectionTitle id="wallet-sales">Sales</ProfileSectionTitle>} />
      <section aria-labelledby="wallet-sales">{sales}</section>
    </>}
  </div>;
}

/**
 * `/wallet/<address>`: any wallet on Blast. An address an account names links to that account's
 * profile, whose own settings decide what a visitor sees. A wallet an account keeps private says so
 * without naming it. Any other wallet shows its PnL in Blast coins, by coin, and its sales.
 */
export function WalletView({ address, nowMs }: Readonly<{ address: string; nowMs: number }>) {
  const enabled = useHydrated();
  const query = useQuery({ ...walletPageQuery(address), enabled }, useAppQueryClient());
  const callsign = query.data?.callsign ?? null;
  const closed = query.isError && isPrivate(query.error);
  const short = shortAddress(address);
  return <>
    <PageBack header />
    <ProfileBoard
      identity={<ProfileIdentity
        avatar={<AvatarBall decorative name={address} size="xl" toneKey={address} />}
        byline={<WalletByline address={address} />}
        name={short}
      />}
      label={`Wallet ${short}`}
    >
      {callsign ? <OwnedNote callsign={callsign} />
        : closed ? <PrivateNote title="This wallet is private">Its owner keeps their portfolio private on Blast.</PrivateNote>
          : <WalletRecord address={address} nowMs={nowMs} page={loadableOf(query, enabled)} retry={() => void query.refetch()} />}
    </ProfileBoard>
  </>;
}
