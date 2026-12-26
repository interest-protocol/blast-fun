"use client";

import { useLayoutEffect } from 'react';
import { createQuotes, CREATE_TEST_SUI_QUOTE_TYPE } from '@blast/core/modules/social/contracts/create.ts';
import { CreateForm } from '#web/components/social/create/CreateForm.tsx';
import { QuotePicker } from '#web/components/social/create/QuoteSheet.tsx';
import { createStore, issuesOf, useCreateState } from '#web/components/social/create/create-store.ts';
import { cx } from '#web/components/social/create/cx.ts';

const quotes = () => createQuotes().filter((coin) => coin.quote_type !== CREATE_TEST_SUI_QUOTE_TYPE);

const SAMPLE_FEE = 10_000_000_000n;

function Raise({ offered }: Readonly<{ offered: ReturnType<typeof quotes> }>) {
  const state = useCreateState();
  useLayoutEffect(() => {
    createStore.reset({
      phase: 'ready', step: 'raise', presaleFeeMist: SAMPLE_FEE, quotes: offered.map((coin) => coin.quote_type),
      bluefinOptions: { status: 'ready', min_tick: -443636, max_tick: 443636 },
      cetusTiers: {}, suiPrice: { usd_price: '3.42', as_of_ms: 1 },
    });
    return () => createStore.reset();
  }, [offered]);
  return <div className={cx('createPage')} data-create-page="">
    <CreateForm state={state} issues={issuesOf(state)} onLogo={() => {}} onList={() => {}} />
    <QuotePicker state={state} />
  </div>;
}

export const Catalog = () => <Raise offered={quotes()} />;
export const ShortList = () => <Raise offered={quotes().slice(0, 6)} />;
