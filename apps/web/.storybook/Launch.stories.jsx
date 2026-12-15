import clsx from 'clsx';
import { useLayoutEffect } from 'react';
import { launchDefaultAmounts } from "@blast/core/modules/social/launch/model.ts";
import { CREATE_QUOTES, CREATE_TEST_SUI_QUOTE_TYPE } from '@blast/core/web/contracts/create.ts';
import { launchRules } from '../e2e/stub/launch.ts';
import { cx } from '#web/components/social/create/cx.ts';
import { lcx } from '#web/components/social/launch/lcx.ts';
import { LaunchSheet } from '#web/components/social/launch/LaunchReview.tsx';
import { CoinMedia } from '#web/components/blast-ui/CoinMedia.tsx';
import { LaunchCard } from '#web/components/social/launch/LaunchCard.tsx';
import { initialLaunchState, issuesOf, launchStore, useLaunchState } from '#web/components/social/launch/launch-store.ts';

const meta = { title: 'Launch/Identity' };
export default meta;

const realPairs = { ...launchRules, quotes: launchRules.quotes.filter(type => type !== CREATE_TEST_SUI_QUOTE_TYPE) };

function Example({ suggestion, discountPct = 0, atMinimum = false, completed = false, payment, rules = launchRules, reviewed = false, logoUrl = null, logoPreview = null, logoFailed = false }) {
  const state = useLaunchState();
  useLayoutEffect(() => {
    const terms = { worker: "0x" + "9".repeat(64), fee_mist: "3000000000" };
    const base = initialLaunchState({ rules, ...(payment ? { post_quantum: terms } : {}), publish: { available: true, reasons: [] } });
    const type = CREATE_QUOTES.find(q => q.symbol === suggestion)?.quote_type;
    const amounts = type ? launchDefaultAmounts(type, 1, discountPct) : null;
    launchStore.reset({
      ...base,
      ...(completed ? { sheetOpen: true, completedLaunch: { publishedLaunchId: "0x" + "1".repeat(64), logoUrl: sample, draft: { ...base.draft, name: "Wheels", symbol: "WHEEL" } } } : {}),
      selectPostQuantum: Boolean(payment),
      ...(payment && payment !== "new" ? { publishing: true, stored: { publishing: true, post_quantum: terms, payment_state: payment } } : {}),
      phase: 'ready', reviewed, logoUrl, logoPreview, logoFailed,
      draft: { ...base.draft, virtual_quote: 268, graduation_target: 759, ...(type && { quote_type: type, ...amounts }) },
      advancedOpen: !!type, suggestedQuote: type ? { type, discountPct, atMinimum } : null,
      amountsFor: null,
    });
  }, [suggestion, discountPct, atMinimum, completed, payment, rules, reviewed, logoUrl, logoPreview, logoFailed]);
  if (!state.rules) return null;
  return <div className={clsx(cx('createPage'), lcx('lc-page'))} data-create-page="" data-launch-page="">
    <LaunchCard form={{ state, rules: state.rules, issues: issuesOf(state) }}
      onLogo={() => launchStore.set({ logoUrl: sample, logoFailed: false })} />
    {completed && <LaunchSheet state={state} onLaunch={() => {}} />}
  </div>;
}

const sample = '/blast-ui/coins/v1-wheels.jpg';
export const Empty = () => <Example />;
export const MissingFields = () => <Example reviewed />;
export const Uploading = () => <Example logoPreview={sample} />;
export const Uploaded = ({ logoUrl = sample }) => <Example logoUrl={logoUrl} />;
Uploaded.args = { logoUrl: sample };
Uploaded.argTypes = { logoUrl: { control: 'text', description: 'Paste a saved Launch poster URL to check playback in Full motion and fallback in Subtle or Off.' } };
export const UploadFailed = () => <Example logoFailed />;

export const PoolSuggestion = () => <Example suggestion="ONE" discountPct={15} />;
export const PoolMinimum = () => <Example suggestion="ONE" atMinimum />;
export const OracleSuggestion = () => <Example suggestion="SUI" />;
export const StableSuggestion = () => <Example suggestion="USDC" />;

export const PairGrid = () => <Example rules={realPairs} />;
PairGrid.play = async ({ canvas }) => {
  const trigger = await canvas.findByRole('button', { name: /^Trading pair,/ });
  trigger.click();
};

export const UpfrontFee = () => <Example payment="new" />;
export const WaitingForPayment = () => <Example payment="waiting" />;
export const PublishingPaid = () => <Example payment="paid" />;
export const RefundPending = () => <Example payment="refunding" />;
export const FeeRefunded = () => <Example payment="refunded" />;
export const LegacyFee = () => <Example payment="legacy" />;

export const CoinLive = () => <Example completed />;
export const HomeLoops = ({ poster }) => <div data-list-row="example" data-list-lane="new">
  {[0, 1, 2].map(key => <CoinMedia alt="" key={key} width={64} height={64} src={poster} />)}
</div>;
HomeLoops.args = { poster: sample };
HomeLoops.argTypes = { poster: { control: 'text', description: 'Paste a saved Launch poster URL to check all three Home logos play without hover.' } };
