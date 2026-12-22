import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { MissingPageMarker } from "#web/components/blast-ui/shell-missing-page.tsx";
import { NotFoundPanel } from "#web/components/blast-ui/NotFoundPanel.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";

import styles from "./SocialPlaceholder.module.css";

/**
 * A social path with nothing behind it (FEATURE-MAP §0.3): an unknown profile or a page that does
 * not exist, inside the app shell. It draws the one Blast 404, which keeps the page's level-one
 * heading; the shell already supplies the tokens and the `main` landmark.
 */
export function SocialNotFound() {
  // The shell marks no rail item current: a missing page belongs to no section.
  return (<>
    <MissingPageMarker />
    <NotFoundPanel />
  </>);
}

/** A profile the server could not read: says so, and offers the same address again. */
export function SocialProfileUnavailable({ callsign }: Readonly<{ callsign: string }>) {
  return (
    <EmptyState
      action={<KitButtonLink href={`/@${callsign}`} prefetch={false} size="xs">Try again</KitButtonLink>}
      className={styles.missing}
      framed
      role="alert"
      title="This profile couldn’t load"
    >
      {diagnosticMessage("Nothing changed. Check your connection and try again.", { code: "service_unavailable" })}
    </EmptyState>
  );
}
