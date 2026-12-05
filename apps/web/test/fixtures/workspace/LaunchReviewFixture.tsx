"use client";

import { useEffect } from "react";

import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import type { LaunchRules } from "@blast/core/modules/social/launch/model.ts";

import { AppShell } from "../../../src/components/blast-ui/AppShell.tsx";
import { BlastUiRoot } from "../../../src/components/blast-ui/BlastUiRoot.tsx";
import { PORTFOLIO_UNAVAILABLE } from "../../../src/components/blast-ui/portfolio.ts";
import { QueryProvider } from "../../../src/lib/query/provider.tsx";
import { LaunchPageFrame, StepBody } from "../../../src/components/social/launch/LaunchScreen.tsx";
import { LaunchLoading } from "../../../src/components/social/launch/LaunchLoading.tsx";
import { LaunchAside, LaunchRail } from "../../../src/components/social/launch/LaunchReview.tsx";
import { lcx } from "../../../src/components/social/launch/lcx.ts";
import { initialLaunchState, launchStore, useLaunchState, type LaunchState } from "../../../src/components/social/launch/launch-store.ts";

const RULES: LaunchRules = {
  meme_decimals: [6, 9],
  quote_fee_bps: 100,
  meme_fee_bps: 50,
  protocol_meme_bps: 250,
  protocol_quote_bps: 150,
  creation_fee: "0",
  protocol_fee_share_bps: 6_500,
  pool_fee_meme_bps: 5_000,
  pool_fee_quote_bps: 1_500,
  quotes: [CREATE_SUI_QUOTE_TYPE],
  cetus_tiers: { [CREATE_SUI_QUOTE_TYPE]: [[200, 10_000]] },
  bluefin_options: { status: "ready", min_tick: -443_636, max_tick: 443_636 },
};

const noop = () => undefined;

/** A filled draft on the last step, as a creator reaches it. */
function reviewState(): LaunchState {
  const base = initialLaunchState({ rules: RULES, publish: { available: true, reasons: [] } });
  return {
    ...base,
    phase: "ready",
    step: "review",
    accountId: "fixture",
    draftId: "00000000-0000-4000-8000-000000000101",
    version: 2,
    logoUrl: "/icon-192.png",
    amountsFor: null,
    networkFees: "wallet",
    selfAddress: `0x${"ab".repeat(32)}`,
    draft: { ...base.draft, name: "Pip", symbol: "PIP", tagline: "The friendliest coin on Sui", virtual_quote: 1_694, graduation_target: 4_800 },
  };
}

const arriving = typeof location !== "undefined" && location.search.includes("loading");

launchStore.reset(arriving ? { ...reviewState(), phase: "loading", step: "coin" } : reviewState());
// The runner drives the steps the way a creator does.
Object.assign(globalThis, { launchFixture: { store: launchStore, review: reviewState } });

/** The last step of making a coin, in the real shell: the step bar, the folds, and the launching card in the right column. */
export function LaunchReviewFixture() {
  return (
    <BlastUiRoot nonce={null}>
      <QueryProvider>
        <AppShell
          aside={<LaunchRail />}
          currentItem={null}
          portfolio={PORTFOLIO_UNAVAILABLE}
          signedIn
          signInHref="/sign-in"
          viewer={null}
        >
          <FixturePage />
        </AppShell>
      </QueryProvider>
    </BlastUiRoot>
  );
}

function FixturePage() {
  const state = useLaunchState();
  useEffect(() => {
    if (state.phase !== "loading") return;
    const timer = setTimeout(() => launchStore.reset(reviewState()), 700);
    return () => clearTimeout(timer);
  }, [state.phase]);
  if (state.phase === "loading") return <LaunchLoading />;
  return (
    <LaunchPageFrame state={state}>
      <fieldset className={lcx("lc-fields")}><StepBody onCover={noop} onCoverRemove={noop} onLogo={noop} state={state} /></fieldset>
      <LaunchAside placement="page" state={state} />
    </LaunchPageFrame>
  );
}
