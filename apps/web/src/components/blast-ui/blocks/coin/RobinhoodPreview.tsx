"use client";

import { contribute, funding, type CampaignBinding } from "@blast/core/modules/robinhood/campaign.ts";
import { useRobinhoodCampaign } from "#web/modules/launchpad-coin/use-robinhood-campaign.ts";
import { useState } from "react";
import { KitButton, KitButtonLink } from "../../kit/KitButton.tsx";
import { LoadingIndicator } from "../../LoadingIndicator.tsx";
import { ProgressBar } from "../../ProgressBar.tsx";
import styles from "./RobinhoodPreview.module.css";

type DisplayTerms = {
  payment: Pick<CampaignBinding["payment"], "symbol" | "decimals">;
  budget: CampaignBinding["budget"];
};

// Example values only. Released campaigns read their own independently checked snapshot.
const USDC = 1_000_000n;
export const exampleTerms = {
  payment: { symbol: "USDC", decimals: 6 },
  budget: { minimum: USDC, liquidity: 200n * USDC, trading: 100n * USDC, serviceFee: 25n * USDC },
};
const EMPTY = 0n;
const PRESETS = [USDC, 5n * USDC, 25n * USDC];

export function RobinhoodEntry({ enabled, launchId }: Readonly<{ enabled?: boolean; launchId: string }>) {
  if (!enabled) return null;
  return (
    <KitButtonLink href={"/coin/" + launchId + "?robinhood=1"} prefetch={false} block size="lg">
      Expand to Robinhood · Preview
    </KitButtonLink>
  );
}

function amount(atoms: bigint, decimals = 6) {
  const unit = 10n ** BigInt(decimals);
  const fraction = (atoms % unit).toString().padStart(decimals, "0").replace(/0+$/, "");
  return String(atoms / unit) + (fraction ? "." + fraction : "");
}

/** Rehearse a community campaign without connecting a wallet or moving funds. */
export function RobinhoodPreview({ symbol, initial = EMPTY }: Readonly<{ symbol: string; initial?: bigint }>) {
  const [raised, setRaised] = useState(initial);
  const { budget } = exampleTerms;
  const { remaining, funded, percent, target } = funding(budget, raised);
  const steps = PRESETS.filter((n) => n < remaining);
  return (
    <section className={styles.campaign} aria-label="Robinhood Chain preview">
      <div>
        <strong>{symbol} on Robinhood Chain</strong>
        <p>Simulation only. No funds move.</p>
      </div>
      <div className={styles.progress}>
        <strong aria-live="polite">{amount(raised)} / {amount(target)} USDC</strong>
        <ProgressBar pct={percent} label="Simulated donations" />
      </div>
      <dl>
        <div><dt>Locked liquidity</dt><dd>{amount(budget.liquidity)} USDC</dd></div>
        <div><dt>Arbitrage capital</dt><dd>{amount(budget.trading)} USDC</dd></div>
        <div><dt>Service fee on launch</dt><dd>{amount(budget.serviceFee)} USDC</dd></div>
      </dl>
      <p>Donations are final, even if the pool never launches. Donors receive no shares or trading profits.</p>
      {funded ? (
        <strong role="status">Target reached in preview. Deployment is disabled.</strong>
      ) : (
        <div className={styles.actions} role="group" aria-label="Simulate a USDC donation">
          {steps.map((n) => (
            <KitButton key={String(n)} type="button" size="lg" onClick={() => setRaised(contribute(budget, raised, n))}>
              +{amount(n)}
            </KitButton>
          ))}
          <KitButton type="button" size="lg" variant="primary" onClick={() => setRaised(contribute(budget, raised, remaining))}>
            Simulate +{amount(remaining)}
          </KitButton>
        </div>
      )}
      <KitButton type="button" variant="text" disabled={raised === initial} onClick={() => setRaised(initial)}>
        Reset preview
      </KitButton>
    </section>
  );
}

function fundingMessage(state: "funded" | "funding" | "dispatched") {
  if (state === "dispatched") return "Worker paid. Waiting for verified liquidity.";
  return state === "funded" ? "Funded. Waiting for the worker." : "Donations are disabled.";
}

export function RobinhoodPanel({ launchId, symbol, released, terms, result, failed, refreshing, refresh }: Readonly<{
  launchId: string;
  symbol: string;
  released: boolean;
  terms?: DisplayTerms;
  result?: { state: "funded" | "funding" | "dispatched"; raised: bigint } | { state: "settled"; raised: bigint; token: string; pool: string };
  failed?: boolean;
  refreshing?: boolean;
  refresh?: () => void;
}>) {
  const progress = result && terms ? funding(terms.budget, result.raised) : undefined;
  return (
    <section className={styles.page} aria-label="Robinhood Chain">
      <KitButtonLink href={"/coin/" + launchId} variant="text" prefetch={false}>Back to {symbol}</KitButtonLink>
      <h1>Expand to Robinhood</h1>
      <p>Fund a second pool for {symbol}. The original Sui liquidity stays in place.</p>
      {!released ? <RobinhoodPreview key={launchId} symbol={symbol} /> : (
        <>
          {failed || !terms ? <p role="alert">Couldn’t verify this campaign. Try again.</p> : !result || !progress ?
            <LoadingIndicator label="Checking the Sui vault" /> : (
              <>
                <ProgressBar pct={progress.percent} label="Vault funding" />
                <p>{amount(result.raised, terms.payment.decimals)} / {amount(progress.target, terms.payment.decimals)} {terms.payment.symbol}</p>
                {result.state === "settled" ? (
                  <dl><dt>Robinhood token</dt><dd>{result.token}</dd><dt>Pool</dt><dd>{result.pool}</dd></dl>
                ) : <p>{fundingMessage(result.state)}</p>}
              </>
            )}
          <KitButton type="button" disabled={!refresh || refreshing} loading={Boolean(refreshing && result)} loadingLabel="Refreshing campaign" onClick={refresh}>Refresh</KitButton>
        </>
      )}
    </section>
  );
}

export function RobinhoodCampaign({ launchId, symbol }: Readonly<{ launchId: string; symbol: string }>) {
  const { query, released, binding } = useRobinhoodCampaign(launchId);
  return <RobinhoodPanel launchId={launchId} symbol={symbol} released={released} terms={binding} result={query.data}
    failed={query.isError} refreshing={query.isFetching} refresh={() => void query.refetch()} />;
}
