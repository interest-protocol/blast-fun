"use client";

import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { LockIcon } from "#web/components/blast-ui/kit/icons.tsx";
import styles from "#web/components/blast-ui/blocks/profile/ProfileBoard.module.css";
import { HelmetMark } from "#web/components/blast-ui/Icons.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { ProfileBalance, PublicBalance } from "./ProfileBalance";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { encodeTradeAction } from "#web/components/social/coins/swap-model.ts";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { PortfolioSell } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";
import { ProfileListNote } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { HOME_PATH } from "#web/components/blast-ui/nav.ts";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import type { Portfolio } from "#web/components/social/app-home/portfolio/index.ts";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { PositionCards } from "#web/components/blast-ui/blocks/profile/PositionCards.tsx";
import type { Loadable } from "#web/components/social/profile/use-profile-data.ts";
import { PositionList } from "#web/components/blast-ui/blocks/profile/PositionList.tsx";
import { position, useMarkedHoldings, usePositionPreferences } from "#web/components/social/profile/use-marked-holdings.ts";

export type PositionPortfolio = Pick<Portfolio, "coins" | "positions" | "hidden" | "retryHoldings" | "quickSell" | "holdingsMessage"> & Partial<Pick<Portfolio, "state" | "address">>;

function SellPosition({ name, control }: Readonly<{ name: string; control: ReturnType<Portfolio["quickSell"]> }>) {
  const run = useShellActions();
  const { swapCoin, ...sell } = control;
  if (!swapCoin || sell.disabled || sell.busy) return <PortfolioSell name={name} {...sell} />;
  return <KitButton size="sm" variant="line" onClick={() => run("openTrade", encodeTradeAction({ side: "sell", coin: swapCoin }))}>Sell</KitButton>;
}

type OwnerHoldings = Readonly<{ portfolio?: PositionPortfolio; callsign: string; pnl: Loadable<SocialPnl> }>;

export function OwnPositions(props: OwnerHoldings) {
  const { portfolio } = props;
  return <>
    {portfolio?.state?.status === "ready" ? <ProfileBalance summary={portfolio.state.summary} address={portfolio.address} hidden={portfolio.hidden} /> : null}
    <div className={styles.walletTools}>
      {portfolio?.address ? <CopyAddress label="Active wallet" copyLabel="Copy active wallet address" value={portfolio.address} /> : null}
      <KitButtonLink id="profile-link-vesting" href="/vesting" icon={<LockIcon />} size="sm" variant="text">Vesting</KitButtonLink>
    </div>
    <WalletPositions {...props} />
  </>;
}

function WalletPositions({ portfolio, callsign, pnl }: OwnerHoldings) {
  const preferences = usePositionPreferences();
  if (!portfolio) return <ProfileListNote>Connect a wallet to see positions.</ProfileListNote>;
  if (portfolio.positions === "unavailable") return <ProfileListNote>
    <DiagnosticText message={portfolio.holdingsMessage ?? diagnosticMessage("Positions unavailable.")} /> <KitButton size="xs" variant="text" onClick={portfolio.retryHoldings}>Try again</KitButton>
  </ProfileListNote>;
  if (portfolio.positions === "pending" || !portfolio.coins) return <ProfileListNote>Reading your positions…</ProfileListNote>;
  return <>
    {!portfolio.hidden && pnl.status === "ready" ? <PositionCards callsign={callsign} coins={portfolio.coins} pnl={pnl.value} /> : null}
    <PositionList {...preferences}
    action={(coin) => <SellPosition name={coin.symbol} control={portfolio.quickSell(coin.key)} />}
    coins={portfolio.coins.map((coin) => position(coin, portfolio.hidden))}
    empty={<EmptyState icon={<HelmetMark />} title="No open positions"><KitButtonLink href={HOME_PATH} size="sm" variant="line">Explore coins</KitButtonLink></EmptyState>}
  /></>;
}

export function PublicPositions({ name, portfolio, retry, hidden = false }: Readonly<{ name: string; retry?: () => void; hidden?: boolean; portfolio: Loadable<SocialPortfolio> }>) {
  const preferences = usePositionPreferences();
  const snapshot = portfolio.status === "ready" ? portfolio.value : null;
  const sync = snapshot?.wallet_sync?.status;
  const { summary, coins } = useMarkedHoldings(sync === "ready" ? snapshot : null, hidden);
  if (sync === "syncing") return <ProfileListNote>Syncing their positions…</ProfileListNote>;
  if (portfolio.status === "error" || snapshot?.coins === null || (snapshot && sync !== "ready")) return <ProfileListNote>
    <DiagnosticText message={(portfolio.status === "error" && portfolio.message) || diagnosticMessage("Their positions could not load.")} /> {retry ? <KitButton size="xs" variant="text" onClick={retry}>Try again</KitButton> : null}
  </ProfileListNote>;
  if (!snapshot?.coins) return <ProfileListNote>Reading their positions…</ProfileListNote>;
  return <>
    {summary ? <PublicBalance summary={summary} snapshot={snapshot} /> : null}
    <PositionList {...preferences} coins={coins} empty={<ProfileListNote>{name} has no other coins.</ProfileListNote>} />
  </>;
}
