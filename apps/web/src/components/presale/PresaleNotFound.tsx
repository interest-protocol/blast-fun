import { isLaunchEnabled } from "@blast/core/lib/launch-flags.ts";

import { NotFoundPanel } from "#web/components/blast-ui/NotFoundPanel.tsx";

/**
 * An unknown or malformed presale path: the one Blast not-found page. These routes render in the
 * root layout with no shell, so this brings both the `main` landmark and the `data-blast-ui` the
 * shared tokens are defined under.
 `/launch` lives in the social layout, so the second action is offered only where that exists.
 */
export function PresaleNotFound() {
  return (
    <main data-blast-ui="">
      <NotFoundPanel launch={isLaunchEnabled("social")} />
    </main>
  );
}
