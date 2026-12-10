import { NotFoundPanel } from "#web/components/blast-ui/NotFoundPanel.tsx";

/**
 * An unknown or malformed presale path: the one Blast not-found page. These routes render in the
 * root layout with no shell, so this brings both the `main` landmark and the `data-blast-ui` the
 * shared tokens are defined under.
 */
export function PresaleNotFound() {
  return (
    <main data-blast-ui="">
      <NotFoundPanel />
    </main>
  );
}
