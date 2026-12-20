"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { shortAddress } from "@blast/core/web/format.ts";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import type { SocialWalletPage } from "@blast/core/web/contracts/wallet-page.ts";
import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { PositionList } from "#web/components/blast-ui/blocks/profile/PositionList.tsx";
import { position, usePositionPreferences } from "#web/components/social/profile/use-marked-holdings.ts";
import { ProfileBoard, ProfileIdentity, ProfileListNote } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { ProfileRecordCard } from "#web/components/blast-ui/blocks/profile/ProfileRecordCard.tsx";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { useWalletExplorer } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { walletPageQuery, type WalletPageAnswer } from "#web/components/social/profile/wallet-page-client.ts";
import { useAmountsHidden } from "#web/components/social/profile/use-profile-data.ts";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { loadableOf, type Loadable } from "#web/lib/query/seed.ts";

import { SegTabs } from "#web/components/blast-ui/kit/Seg.tsx";
import { WalletHistory } from "./WalletHistory.tsx";
import { WalletTrades } from "./ProfileTrades.tsx";

/**
 * The title already reads the short address, so the byline is the actions: copy it in full, open it
 * on the viewer’s explorer, and open the profile of the public account the naming rule gives it.
 */
function WalletByline({ address, callsign }: Readonly<{ address: string; callsign: string | null }>) {
  const explorer = useWalletExplorer(address);
  return <>
    <CopyAddress value={address} name="Copy address" copyLabel={shortAddress(address)} inline />
    {explorer ? <TransactionLink href={explorer.url} label={explorer.label} /> : null}
    {callsign ? <KitButtonLink href={`/@${callsign}`} size="xs" variant="text">@{callsign}</KitButtonLink> : null}
  </>;
}

/** A held coin's row. Its cost lives in the PnL above, so the gain cell points there. */
function holding(coin: PortfolioCoin, hidden: boolean) {
  const row = position(coin, hidden);
  return hidden ? row : { ...row, gainMissing: { note: "This wallet’s gains are in its PnL above." } };
}

/** Everything the wallet holds now, SUI and stablecoins included, valued as a profile's positions are. */
function WalletHoldings({ coins, hidden, retry }: Readonly<{ coins: readonly PortfolioCoin[] | null | undefined; hidden: boolean; retry: () => void }>) {
  const preferences = usePositionPreferences();
  if (coins === undefined) return <ProfileListNote>Reading holdings…</ProfileListNote>;
  if (coins === null) return <ProfileListNote>
    <DiagnosticText message={diagnosticMessage("Holdings could not load.")} /> <KitButton size="xs" variant="text" onClick={retry}>Try again</KitButton>
  </ProfileListNote>;
  return <PositionList {...preferences} coins={coins.map((coin) => holding(coin, hidden))} empty={<ProfileListNote>This wallet holds no coins.</ProfileListNote>} />;
}

const sections = [
  { value: "trades", label: "Trades", id: "wallet-trades", "aria-controls": "wallet-section" },
  { value: "holdings", label: "Holdings", id: "wallet-holdings", "aria-controls": "wallet-section" },
  { value: "sales", label: "Sale PnL", id: "wallet-sales", "aria-controls": "wallet-section" },
] as const;

function WalletRecord({ address, nowMs, page, retry }: Readonly<{ address: string; nowMs: number; page: Loadable<SocialWalletPage>; retry: () => void }>) {
  const hidden = useAmountsHidden();
  const [section, setSection] = useState<(typeof sections)[number]["value"]>("trades");
  const pnl: Loadable<SocialPnl> = page.status === "ready" ? { status: "ready", value: page.value.pnl } : page;
  return <div className={styles.overview}>
    <ProfileRecordCard claimable={null} hidden={hidden} own={false} ownerCallsign={address} pnl={pnl} retry={retry} wallet />
    <SegTabs items={sections} size="lg" aria-label="Wallet activity" value={section} onValueChange={setSection} />
    <section id="wallet-section" role="tabpanel" aria-labelledby={`wallet-${section}`}>
      {section === "holdings" && <WalletHoldings coins={page.status === "ready" ? page.value.coins : page.status === "error" ? null : undefined} hidden={hidden} retry={retry} />}
      {section !== "holdings" && (hidden ? <ProfileListNote>Amounts hidden</ProfileListNote> : section === "trades"
        ? <WalletHistory key={address} address={address} />
        : <WalletTrades address={address} nowMs={nowMs} />)}
    </section>
  </div>;
}

/**
 * `/wallet/<address>`: a wallet's profile, whoever holds it. What is on chain shows for every
 * address: its PnL in Blast coins, what it holds now, and its indexed trades. Only a public, sharing account's
 * wallet names that account, as Holders does.
 */
export function WalletView({ address, initial, nowMs }: Readonly<{ address: string; initial: WalletPageAnswer | null; nowMs: number }>) {
  const enabled = useHydrated();
  const query = useQuery({
    ...walletPageQuery(address),
    enabled,
    // The server's read, so the browser does not ask again on arrival.
    ...(initial ? { initialData: initial, initialDataUpdatedAt: nowMs } : {}),
  }, useAppQueryClient());
  const short = shortAddress(address);
  return <>
    <PageBack header />
    <ProfileBoard
      identity={<ProfileIdentity
        avatar={<AvatarBall decorative name={address} size="xl" toneKey={address} />}
        byline={<WalletByline address={address} callsign={query.data?.callsign ?? null} />}
        name={short}
      />}
      label={`Wallet ${short}`}
    >
      <WalletRecord address={address} nowMs={nowMs} page={loadableOf(query, enabled)} retry={() => void query.refetch()} />
    </ProfileBoard>
  </>;
}
