import clsx from 'clsx';
import { useLayoutEffect } from 'react';
import { launchRules } from '../e2e/stub/launch.ts';
import { cx } from '#web/components/social/create/cx.ts';
import { lcx } from '#web/components/social/launch/lcx.ts';
import { LaunchCard } from '#web/components/social/launch/LaunchCard.tsx';
import { initialLaunchState, issuesOf, launchStore, useLaunchState } from '#web/components/social/launch/launch-store.ts';

const meta = { title: 'Launch/Identity' };
export default meta;

function Example({ reviewed = false, logoUrl = null, logoPreview = null, logoFailed = false }) {
  const state = useLaunchState();
  useLayoutEffect(() => {
    const base = initialLaunchState({ rules: launchRules, publish: { available: true, reasons: [] } });
    launchStore.reset({
      ...base, phase: 'ready', reviewed, logoUrl, logoPreview, logoFailed,
      draft: { ...base.draft, virtual_quote: 268, graduation_target: 759 },
      amountsFor: null,
    });
  }, [reviewed, logoUrl, logoPreview, logoFailed]);
  if (!state.rules) return null;
  return <div className={clsx(cx('createPage'), lcx('lc-page'))} data-create-page="" data-launch-page="">
    <LaunchCard form={{ state, rules: state.rules, issues: issuesOf(state) }}
      onLogo={() => launchStore.set({ logoUrl: sample, logoFailed: false })} />
  </div>;
}

const sample = '/blast-ui/coins/v1-wheels.jpg';
export const Empty = () => <Example />;
export const MissingFields = () => <Example reviewed />;
export const Uploading = () => <Example logoPreview={sample} />;
export const Uploaded = () => <Example logoUrl={sample} />;
export const UploadFailed = () => <Example logoFailed />;
