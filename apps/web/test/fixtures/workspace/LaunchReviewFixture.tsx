"use client";

import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import type { LaunchRules } from "@blast/core/modules/social/launch/model.ts";

import { AppShell } from "../../../src/components/blast-ui/AppShell.tsx";
import { BlastUiRoot } from "../../../src/components/blast-ui/BlastUiRoot.tsx";
import { PORTFOLIO_UNAVAILABLE } from "../../../src/components/blast-ui/portfolio.ts";
import { QueryProvider } from "../../../src/lib/query/provider.tsx";
import { LaunchPageFrame, StepBody } from "../../../src/components/social/launch/LaunchScreen.tsx";
import { LaunchAside, LaunchRail, LaunchSheet } from "../../../src/components/social/launch/LaunchReview.tsx";
import { lcx } from "../../../src/components/social/launch/lcx.ts";
import { defaultLaunchDraft, fillLaunchAmounts, initialLaunchState, launchStore, useLaunchState, type LaunchState } from "../../../src/components/social/launch/launch-store.ts";
import { resetToFreshLaunchDraft } from "../../../src/components/social/launch/use-launch-draft.ts";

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

/** The page as it opens, before the creator types and before the price lands. */
function freshState(): LaunchState {
  return { ...initialLaunchState({ rules: RULES, publish: { available: true, reasons: [] } }), phase: "ready", accountId: "fixture" };
}

launchStore.reset(reviewState());
// The runner walks the steps the way a creator does. `defaults` is the page's
// own starting draft, `fresh` the whole page before anyone types, and `fill`
// the price arriving: a check needs that one to prove the raise amounts the
// page writes itself do not count as the creator's work.
Object.assign(globalThis, { launchFixture: { store: launchStore, defaults: defaultLaunchDraft, fresh: freshState, fill: fillLaunchAmounts } });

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
  return (
    <LaunchPageFrame after={<LaunchSheet onLaunch={noop} onReset={resetToFreshLaunchDraft} state={state} />} state={state}>
      <fieldset className={lcx("lc-fields")}><StepBody onCover={noop} onCoverRemove={noop} onLogo={noop} state={state} /></fieldset>
      <LaunchAside placement="page" state={state} />
    </LaunchPageFrame>
  );
}
