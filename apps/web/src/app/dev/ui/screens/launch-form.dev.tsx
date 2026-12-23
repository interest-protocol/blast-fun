import type { LaunchRules } from "@blast/core/modules/social/launch/model.ts";

import { LaunchCard, type LaunchImageActions } from "#web/components/social/launch/LaunchCard.tsx";
import { LaunchSheet } from "#web/components/social/launch/LaunchReview.tsx";
import { useLaunchPayment } from "#web/components/social/launch/launch-payment.ts";
import { issuesOf, type LaunchState } from "#web/components/social/launch/launch-store.ts";

function ignore(): void {}

/** The form and its sheet as `/launch` wires them, for the gallery and the tests. Without `onLaunch`, the form alone. */
export function LaunchFixture({ state, rules, onLogo = ignore, onLaunch, ...images }: Partial<LaunchImageActions> & Readonly<{ state: LaunchState; rules?: LaunchRules; onLaunch?: () => void }>) {
  const issues = issuesOf(state);
  const payment = useLaunchPayment(state, issues);
  return <>
    <LaunchCard form={{ state, issues, rules: rules ?? state.rules! }} onLogo={onLogo} payment={payment} {...images} />
    {onLaunch ? <LaunchSheet onLaunch={onLaunch} payment={payment} state={state} /> : null}
  </>;
}
