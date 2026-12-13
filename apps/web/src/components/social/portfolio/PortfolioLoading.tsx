"use client";

import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import fadeCard from "#web/components/blast-ui/FadeCard.module.css";
import clsx from "clsx";
import { Button, IconButton } from "#web/components/blast-ui/Button.tsx";
import { Segmented } from "#web/components/blast-ui/Segmented.tsx";
import { EyeIcon, ArrowDownIcon, ArrowUpIcon, BridgeIcon } from "#web/components/blast-ui/Icons.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { SkeletonText as Text } from "#web/components/blast-ui/Skeleton.tsx";
import { LockIcon } from "../profile/ProfileIcons";
import { CreatorEarningsSkeleton } from "../creator-earnings/CreatorEarningsSkeleton";
import creator from "../creator-earnings/CreatorEarnings.module.css";
import { RewardsSkeleton } from "../rewards/RewardsSkeleton";
import { RowSkeletons } from "./HoldingsSkeleton";
import portfolio from "./Portfolio.module.css";
import { heroFigures, totalParts } from "./portfolio-model";
import { portfolioTabs } from "#web/components/blast-ui/portfolio-navigation.ts";
import { usePortfolioTab } from "./portfolio-tab";
import { useAccountWallets } from "../account-wallets";
import { useSocialViewer } from "../SignInGate";
import { useAmountsHidden } from "../profile/use-profile-data";
import { useShellPortfolioContext } from "../shell-portfolio-context";
import { PORTFOLIO_PERIODS } from "./portfolio-history";
import { useBridge } from "../bridge/bridge-context.tsx";

const ACTION_ICONS = { Deposit: ArrowDownIcon, Withdraw: ArrowUpIcon, Bridge: BridgeIcon } as const;

/** The live rows' buttons, disabled: Deposit, Withdraw and Bridge (while it is on), primary at the trailing edge on desktop. */
function PortfolioActions({ mobile = false }: Readonly<{ mobile?: boolean }>) {
  const bridge = useBridge();
  const labels = (["Deposit", "Withdraw", ...(bridge ? ["Bridge"] as const : [])] as const);
  return (
    <div className={mobile ? portfolio.actsM : portfolio.actsD} data-three={(mobile && bridge) || undefined}>
      {(mobile ? labels : [...labels].reverse()).map((label) => {
        const Icon = ACTION_ICONS[label];
        return (
          <Button
            disabled
            key={label}
            size={mobile ? "lg" : "md"}
            variant={label === "Deposit" ? "primary" : "secondary"}
          >
            <Icon />
            {label}
          </Button>
        );
      })}
    </div>
  );
}

export function PortfolioLoading() {
  const tab = usePortfolioTab();
  const hidden = useAmountsHidden();
  const { signedIn, sessionPending } = useSocialViewer();
  const { hasOther } = useAccountWallets();
  const { state } = useShellPortfolioContext();
  // The shell can show one wallet while the landed page opens on both.
  const cachedTotal = signedIn && !sessionPending && !hasOther && state.status === "ready"
    ? state.summary.total_usd
    : null;
  const total = cachedTotal === null ? null : totalParts(cachedTotal, hidden);
  const tabs = portfolioTabs();

  return (
    <article
      aria-busy="true"
      aria-label="Loading portfolio"
      className={portfolio.page}
      data-route-loading="portfolio"
    >
      <PageHeader actions={<PortfolioActions />} title="Portfolio" />
      <section
        aria-label="Your portfolio"
        className={clsx("card", fadeCard.surface, portfolio.hero)}
        id="pfHero"
      >
        <div className={portfolio.head}>
          <div className={portfolio.sum}>
            <span className={portfolio.lbl}>
              {total ? "Portfolio value" : <Text>Portfolio value</Text>}
              <IconButton aria-label="Hide amounts" className={portfolio.eye} disabled size="xs">
                <EyeIcon />
              </IconButton>
              <span aria-hidden="true" className={portfolio.priv}><LockIcon /><Text>Only you</Text></span>
            </span>
            <div className={clsx(portfolio.val, "num")} data-long={total !== null && total.whole.length > 11 || undefined}>
              {total ? <>{total.whole}{total.cents && <span className={portfolio.c}>{total.cents}</span>}</> : <Text>Amount</Text>}
            </div>
            <div className={portfolio.chg}><Text>Valuation coverage</Text></div>
          </div>
          <Segmented className={portfolio.period} disabled label="Range" onChange={() => undefined} options={PORTFOLIO_PERIODS} size="sm" value="1w" />
        </div>
        {!hidden && <div aria-label="Loading the value history" className={portfolio.chart} role="status" />}
        <div className={portfolio.mix}>
          <div aria-hidden="true" className={portfolio.alloc} />
          <div className={portfolio.split}>
            {heroFigures({ total: null, coins: null, committed: null, claimable: null }, true).map((figure) => (
              <ButtonBase className={portfolio.st} disabled key={figure.key}>
                <span>{figure.label}</span>
                <b className="num">
                  <Text>Amount</Text>
                </b>
              </ButtonBase>
            ))}
          </div>
        </div>
        <PortfolioActions mobile />
      </section>
      <div className={portfolio.secs}>
        <section
          aria-label="Your holdings"
          className={clsx("card", fadeCard.surface, portfolio.hold)}
          id="pfHold"
        >
          <div className={clsx(portfolio.tabs, fadeCard.heading)}>
            <Segmented disabled label="Holdings" onChange={() => undefined} options={tabs} value={tab} />
          </div>
          <div className={portfolio.body}>
            {tab === "claims" ? (
              <>
                <RowSkeletons kind="vestings" />
                <RewardsSkeleton />
                <section aria-label="Creator earnings" className={creator.section}>
                  <div className={creator.header}>
                    <h3>Creator earnings</h3>
                    <span aria-hidden="true" className={creator.refresh}><Text>↻</Text></span>
                  </div>
                  <CreatorEarningsSkeleton />
                </section>
              </>
            ) : (
              <RowSkeletons
                kind={
                  tab === "presales" ? "presales" : "coins"
                }
              />
            )}
          </div>
        </section>
      </div>
    </article>
  );
}
