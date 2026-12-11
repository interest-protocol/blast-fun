import { isLaunchEnabled } from "@blast/core/lib/launch-flags.ts";

import { NotFoundPanel } from "#web/components/blast-ui/NotFoundPanel.tsx";

/**
 * The launchpad's 404: the one Blast not-found page. The launchpad sits outside `BlastUiRoot`
 * (`LaunchpadShell` sets only `data-launchpad-theme`), so the panel brings its own `data-blast-ui`
 * for the shared tokens, as `ErrorFallback` does. The shell supplies the `main` landmark.
 `/launch` lives in the social layout, so the second action is offered only where that exists.
 */
export function LaunchpadNotFound() {
  return (
    <div data-blast-ui="">
      <NotFoundPanel launch={isLaunchEnabled("social")} />
    </div>
  );
}
