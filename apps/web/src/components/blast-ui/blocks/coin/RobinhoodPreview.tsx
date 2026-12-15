"use client";

import { contribute, funding, PILOT, TARGET, USDC } from "@blast/core/modules/robinhood/campaign.ts";
import { useRobinhoodCampaign } from "#web/modules/launchpad-coin/use-robinhood-campaign.ts";
import { useState } from "react";
import { KitButton, KitButtonLink } from "../../kit/KitButton.tsx";
import { LoadingIndicator } from "../../LoadingIndicator.tsx";
import { ProgressBar } from "../../ProgressBar.tsx";
import styles from "./RobinhoodPreview.module.css";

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

function amount(atoms: bigint) {
  const fraction = (atoms % USDC).toString().padStart(6, "0").replace(/0+$/, "");
  return String(atoms / USDC) + (fraction ? "." + fraction : "");
}

/** Rehearse a community campaign without connecting a wallet or moving funds. */
export function RobinhoodPreview({ symbol, initial = EMPTY }: Readonly<{ symbol: string; initial?: bigint }>) {
  const [raised, setRaised] = useState(initial);
  const { remaining, funded, percent } = funding(raised);
  const steps = PRESETS.filter((n) => n < remaining);
  return (
    <section className={styles.campaign} aria-label="Robinhood Chain preview">
      <div>
        <strong>{symbol} on Robinhood Chain</strong>
        <p>Simulation only. No funds move.</p>
      </div>
      <div className={styles.progress}>
        <strong aria-live="polite">{amount(raised)} / {amount(TARGET)} USDC</strong>
        <ProgressBar pct={percent} label="Simulated donations" />
      </div>
      <dl>
        <div><dt>Locked liquidity</dt><dd>{amount(PILOT.coin + PILOT.weth)} USDC</dd></div>
        <div><dt>Arbitrage capital</dt><dd>{amount(PILOT.inventory)} USDC</dd></div>
        <div><dt>Service fee on launch</dt><dd>{amount(PILOT.service)} USDC</dd></div>
      </dl>
      <p>Donations are final, even if the pool never launches. Donors receive no shares or trading profits.</p>
      {funded ? (
        <strong role="status">Target reached in preview. Deployment is disabled.</strong>
      ) : (
        <div className={styles.actions} role="group" aria-label="Simulate a USDC donation">
          {steps.map((n) => (
            <KitButton key={String(n)} type="button" size="lg" onClick={() => setRaised(contribute(raised, n))}>
              +{amount(n)}
            </KitButton>
          ))}
          <KitButton type="button" size="lg" variant="primary" onClick={() => setRaised(contribute(raised, remaining))}>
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

function fundingMessage(state: "funded" | "funding") {
  return state === "funded" ? "Funded. Waiting for verified liquidity." : "Donations are disabled.";
}

export function RobinhoodPanel({ launchId, symbol, released, result, failed, refreshing, refresh }: Readonly<{
  launchId: string;
  symbol: string;
  released: boolean;
  result?: { state: "funded" | "funding"; raised: bigint } | { state: "settled"; raised: bigint; token: string; pool: string };
  failed?: boolean;
  refreshing?: boolean;
  refresh?: () => void;
}>) {
  return (
    <section className={styles.page} aria-label="Robinhood Chain">
      <KitButtonLink href={"/coin/" + launchId} variant="text" prefetch={false}>Back to {symbol}</KitButtonLink>
      <h1>Expand to Robinhood</h1>
      <p>Fund a second pool for {symbol}. The original Sui liquidity stays in place.</p>
      {!released ? <RobinhoodPreview key={launchId} symbol={symbol} /> : (
        <>
          {failed ? <p role="alert">Couldn’t verify this campaign. Try again.</p> : !result ?
            <LoadingIndicator label="Checking the Sui vault" /> : (
              <>
                <ProgressBar pct={funding(result.raised).percent} label="Vault funding" />
                <p>{amount(result.raised)} / {amount(TARGET)} USDC</p>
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
  const { query, released } = useRobinhoodCampaign(launchId);
  return <RobinhoodPanel launchId={launchId} symbol={symbol} released={released} result={query.data}
    failed={query.isError} refreshing={query.isFetching} refresh={() => void query.refetch()} />;
}
