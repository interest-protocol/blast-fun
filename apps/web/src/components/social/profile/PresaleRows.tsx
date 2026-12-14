"use client";

import { hoverExcerpt } from "#web/lib/hover-text.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { HelmetMark } from "#web/components/blast-ui/Icons.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { CoinVerifiedMark } from "#web/components/blast-ui/CoinVerifiedMark.tsx";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import type { ProfilePresale, SocialProfileCalls } from "@blast/core/web/contracts/profile-page.ts";
import { Sparkline } from "#web/components/charts/MarketSparkline.tsx";
import { CallsSkeleton } from "./CallsSkeleton";
import { sparkOf, usePrice } from "../prices/price-client";
import styles from "./Profile.module.css";
import { PresaleMark, StatusChip } from "./parts";
import { callRow } from "./profile-model";
import type { Loadable } from "./use-profile-data";

export function CallsList({ calls, hidden, onRetry }: Readonly<{ hidden: boolean; calls: Loadable<SocialProfileCalls>; onRetry?: () => void }>) {
  if (calls.status === "loading" || calls.status === "none") {
    return <CallsSkeleton />;
  }
  if (calls.status === "error") {
    return (
      <EmptyState action={onRetry ? <KitButton onClick={onRetry} size="sm">Try again</KitButton> : null} role="alert" title="Backed presales could not load">
        {calls.message ?? diagnosticMessage("Nothing changed. Check your connection and try again.")}
      </EmptyState>
    );
  }
  if (calls.value.calls.length === 0) return <EmptyState action={<KitButtonLink href="/presale" size="sm">Browse presales</KitButtonLink>} icon={<HelmetMark />} title="No public presale activity yet" />;
  return (
    <div className={styles.rows}>
      {calls.value.calls.map((call) => {
        const row = callRow(call);
        return (
          <Link className={styles.prow} href={presalePath(row.presale.presale_id)} key={row.presale.presale_id}>
            <PresaleMark presale={row.presale} />
            <span className={styles.t}>
              {row.presale.verified_team ? <span className={styles.named}><b>{row.presale.name}</b><CoinVerifiedMark /></span> : <b>{row.presale.name}</b>}
              {!hidden ? <span>{row.sub}</span> : null}
              {row.why ? <span className={styles.why} title={hoverExcerpt(row.why)}>{row.why}</span> : null}
            </span>
            {row.result ? <CallSpark presaleId={row.presale.presale_id} up={row.result.tone === "up"} /> : null}
            <span className={styles.v}>
              {row.result ? (
                <>
                  <b className={styles[row.result.tone]}>{row.result.text}</b>
                  <span>since presale</span>
                </>
              ) : (
                <StatusChip status={row.status.tone} />
              )}
            </span>
          </Link>
        );
      })}
    </div>
  );
}

/** Presales created by this account; only the owner receives this list. */
export function CreatedPresalesList({ presales, onRetry }: Readonly<{ presales: Loadable<readonly ProfilePresale[]>; onRetry?: () => void }>) {
  if (presales.status === "loading" || presales.status === "none") {
    return <CallsSkeleton created />;
  }
  if (presales.status === "error") {
    return (
      <EmptyState action={onRetry ? <KitButton onClick={onRetry} size="sm">Try again</KitButton> : null} role="alert" title="Your created presales could not load">
        {presales.message ?? diagnosticMessage("Check your connection and try again.")}
      </EmptyState>
    );
  }
  if (presales.value.length === 0) {
    return <EmptyState action={<KitButtonLink href="/create" size="sm">Create a presale</KitButtonLink>} icon={<HelmetMark />} title="No created presales yet" />;
  }
  return (
    <div className={styles.rows}>
      {presales.value.map((presale) => (
        <Link className={styles.prow} href={presalePath(presale.presale_id)} key={presale.presale_id}>
          <PresaleMark presale={presale} />
          <span className={styles.t}>
            {presale.verified_team ? <span className={styles.named}><b>{presale.name}</b><CoinVerifiedMark /></span> : <b>{presale.name}</b>}
            <span>{presale.symbol} · {presale.fill_pct}% filled</span>
          </span>
          <span className={styles.v}><StatusChip status={presale.status} /></span>
        </Link>
      ))}
    </div>
  );
}
/**
 * A trading call's line since launch, read with the rest of the page's calls
 * in one request. Its 89×28 place is kept while the line loads or when the
 * coin has no history, so the row never moves.
 */
function CallSpark({ presaleId, up }: Readonly<{ presaleId: string; up: boolean }>) {
  const price = usePrice({ presaleId, window: "launch" });
  return <Sparkline className={styles.spark} height={28} points={sparkOf(price)} slot="profile-call-sparkline" up={up} width={89} />;
}
