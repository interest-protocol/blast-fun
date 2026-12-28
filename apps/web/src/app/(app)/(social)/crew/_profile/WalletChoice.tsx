"use client";

import { useQuery } from "@tanstack/react-query";
import { NO_VALUE, shortAddress } from "@blast/core/web/format.ts";
import { DataRow } from "#web/components/blast-ui/DataList.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { pnlFigure } from "#web/components/blast-ui/blocks/profile/pnl-model.ts";
import { ProfileWalletLine, ProfileWallets as WalletsBlock } from "#web/components/blast-ui/blocks/profile/ProfileWallets.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { walletPageQuery } from "#web/components/social/profile/wallet-page-client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useLeadWallets, walletTotal, type ProfileWallets } from "./use-profile-wallets.ts";

/** A wallet in the picker reads its result only while the picker shows it. */
function WalletRow({ address, selected, hidden, onSelect }: Readonly<{ address: string; selected: boolean; hidden: boolean; onSelect: () => void }>) {
  const page = useQuery({ ...walletPageQuery(address), refetchInterval: false }, useAppQueryClient());
  const { text, tone } = pnlFigure(page.data ? walletTotal(page.data.pnl) : null, hidden, true);
  return <DataRow
    copy={{ value: address, label: `Copy the full address ${shortAddress(address)}` }}
    mark={<AvatarBall decorative name={address.slice(2)} toneKey={address} />}
    name={shortAddress(address)}
    onSelect={onSelect}
    selected={selected}
    title={address}
    tone={tone}
    value={page.isPending ? <SkeletonText>+$0,000</SkeletonText> : page.isError ? NO_VALUE : text}
  />;
}

/** The profile's wallet, beside its counts. */
export function WalletAddress({ wallets }: Readonly<{ wallets: ProfileWallets }>) {
  return <ProfileWalletLine addresses={wallets.addresses} pending={wallets.pending} retry={wallets.failed ? wallets.retry : undefined} />;
}

/** Which wallets this profile shows, and what each made. */
export function WalletChoice({ wallets, hidden }: Readonly<{ wallets: ProfileWallets; hidden: boolean }>) {
  const lead = useLeadWallets(wallets);
  const { addresses, selected, choose } = wallets;
  return <WalletsBlock addresses={addresses} hidden={hidden} lead={lead} onSelect={choose} selected={selected}
    row={(address, pick) => <WalletRow address={address} hidden={hidden} onSelect={pick} selected={address === selected} />} />;
}
