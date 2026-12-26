"use client";

import clsx from 'clsx';
import { useLayoutEffect, useRef } from 'react';
import { coreCoin, fromCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { launchDefaultAmounts } from "@blast/core/modules/social/launch/model.ts";
import { createQuotes, CREATE_TEST_SUI_QUOTE_TYPE } from '@blast/core/web/contracts/create.ts';
import { launchRulesSchema } from '@blast/core/modules/social/contracts/launch.ts';
import { cx } from '#web/components/social/create/cx.ts';
import { lcx } from '#web/components/social/launch/lcx.ts';
import { CoinMedia } from '#web/components/blast-ui/CoinMedia.tsx';
import { LaunchFixture } from './launch-form.dev.tsx';
import { initialLaunchState, launchStore, useLaunchState, type LaunchState } from '#web/components/social/launch/launch-store.ts';

// The e2e stub's rules (e2e/stub/launch.ts): every quote coin, including Test SUI.
const launchRules = fromCatalog(() => launchRulesSchema.parse({
  meme_decimals: [6, 9], quote_fee_bps: 100, meme_fee_bps: 50, protocol_meme_bps: 250,
  protocol_quote_bps: 150, creation_fee: '0', protocol_fee_share_bps: 6500,
  pool_fee_meme_bps: 5000, pool_fee_quote_bps: 1500,
  quotes: createQuotes().map(q => q.quote_type), cetus_tiers: {},
  bluefin_options: { status: 'ready', min_tick: -443636, max_tick: 443636 },
}));
const realPairs = fromCatalog(() => ({ ...launchRules(), quotes: launchRules().quotes.filter(type => type !== CREATE_TEST_SUI_QUOTE_TYPE) }));

type Payment = 'new' | 'waiting' | 'paid' | 'refunding' | 'refunded' | 'legacy';
type ExampleProps = Readonly<{
  /** SUI, USDC, or the first coin whose price comes from its pool. */
  suggestion?: "SUI" | "USDC" | "pool"; atMinimum?: boolean; completed?: boolean; payment?: Payment;
  rules?: ReturnType<typeof launchRules>; reviewed?: boolean; logoUrl?: string | null; logoPreview?: string | null; logoFailed?: boolean;
}>;

function Example({ suggestion, atMinimum = false, completed = false, payment, rules = launchRules(), reviewed = false, logoUrl = null, logoPreview = null, logoFailed = false }: ExampleProps) {
  const state = useLaunchState();
  useLayoutEffect(() => {
    const terms = { worker: "0x" + "9".repeat(64), fee_mist: "3000000000" };
    const base = initialLaunchState({ rules, ...(payment ? { post_quantum: terms } : {}), publish: { available: true, reasons: [] } });
    const type = createQuotes().find(q => suggestion === "pool" ? coreCoin(q.quote_type)?.priceSource === "pool" : q.symbol === suggestion)?.quote_type;
    const amounts = type ? launchDefaultAmounts(type, 1) : null;
    launchStore.reset({
      ...base,
      ...(completed ? { sheetOpen: true, completedLaunch: { publishedLaunchId: "0x" + "1".repeat(64), logoUrl: sample, draft: { ...base.draft, name: "Wheels", symbol: "WHEEL" } } } : {}),
      selectPostQuantum: Boolean(payment),
      ...(payment && payment !== "new" ? { publishing: true, stored: { publishing: true, post_quantum: terms, payment_state: payment } as LaunchState['stored'] } : {}),
      phase: 'ready', checkingWallet: false, reviewed, logoUrl, logoPreview, logoFailed,
      draft: { ...base.draft, virtual_quote: 268, graduation_target: 759, ...(type && { quote_type: type, ...amounts }) },
      advancedOpen: !!type, suggestedQuote: type ? { type, atMinimum } : null,
      amountsFor: null,
    });
  }, [suggestion, atMinimum, completed, payment, rules, reviewed, logoUrl, logoPreview, logoFailed]);
  if (!state.rules) return null;
  return <div className={clsx(cx('createPage'), lcx('lc-page'))} data-create-page="" data-launch-page="">
    <LaunchFixture state={state} onLogo={() => launchStore.set({ logoUrl: sample, logoFailed: false })} onLaunch={() => {}} />
  </div>;
}

const sample = '/blast-ui/coins/v1-wheels.jpg';
export const Empty = () => <Example />;
export const MissingFields = () => <Example reviewed />;
export const Uploading = () => <Example logoPreview={sample} />;
export const Uploaded = () => <Example logoUrl={sample} />;
export const UploadFailed = () => <Example logoFailed />;

export const PoolSuggestion = () => <Example suggestion="pool" />;
export const PoolMinimum = () => <Example suggestion="pool" atMinimum />;
export const OracleSuggestion = () => <Example suggestion="SUI" />;
export const StableSuggestion = () => <Example suggestion="USDC" />;

// Opens the pair picker once, as a trader would, so the grid shows on load.
export function PairGrid() {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // The card mounts a frame or two after the store is seeded; give up after about a second.
    const started = performance.now();
    let frame = 0;
    const open = () => {
      const trigger = host.current?.querySelector<HTMLButtonElement>('[aria-label^="Trading pair,"]');
      if (trigger) trigger.click();
      else if (performance.now() - started < 1000) frame = requestAnimationFrame(open);
    };
    frame = requestAnimationFrame(open);
    return () => cancelAnimationFrame(frame);
  }, []);
  return <div ref={host}><Example rules={realPairs()} /></div>;
}

export const UpfrontFee = () => <Example payment="new" />;
export const WaitingForPayment = () => <Example payment="waiting" />;
export const PublishingPaid = () => <Example payment="paid" />;
export const RefundPending = () => <Example payment="refunding" />;
export const FeeRefunded = () => <Example payment="refunded" />;
export const LegacyFee = () => <Example payment="legacy" />;

export const CoinLive = () => <Example completed />;
export const HomeLoops = () => <div data-list-row="example" data-list-lane="new">
  {[0, 1, 2].map(key => <CoinMedia alt="" key={key} width={64} height={64} src={sample} />)}
</div>;
