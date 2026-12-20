import { lazy } from "react";

import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

// The server sends all three lanes before the lazy component loads. Ship their
// grid and compact breakpoint with Home so the first paint has the final widths.
import "./DesktopHome.module.css";
// Keep the search, filters and view switch aligned before the desktop chunk arrives.
import "#web/components/blast-ui/blocks/home/desktop/DesktopTabs.module.css";

// The server streams populated lanes. Reserve their final header, card inset
// and row dimensions before the interactive controls hydrate.
import "#web/components/blast-ui/blocks/home/desktop/DesktopLane.module.css";
import "#web/components/blast-ui/blocks/home/desktop/DesktopCoinRow.module.css";
import "#web/components/blast-ui/blocks/home/RowSignals.module.css";

// React retains a failed import. Reload the document on explicit retry so
// the browser can request the desktop bundle again after a connection loss.
function DesktopUnavailable() {
  return <EmptyState framed role="alert" title="Home did not load"
    action={<KitButton size="sm" onClick={() => window.location.reload()}>Reload</KitButton>} />;
}

// For requests without a phone hint, render both layouts. During hydration the phone can drop
// the desktop Activity before React requests its JavaScript.
export const DesktopHome = lazy(() => import("./DesktopHome").then(
  module => ({ default: module.DesktopHome }),
  () => ({ default: DesktopUnavailable }),
));
