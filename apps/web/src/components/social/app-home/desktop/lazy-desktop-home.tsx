import dynamic from "next/dynamic";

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
  return <EmptyState framed role="alert" title="Home couldn’t load"
    action={<KitButton size="sm" onClick={() => window.location.reload()}>Reload</KitButton>} />;
}

// Requests without a phone hint get both layouts. The server names this one's scripts in the page, so
// they load beside React's: asked for only once React runs, its Buy buttons are drawn but dead until then.
export const DesktopHome = dynamic(() => import("./DesktopHome").then(
  module => module.DesktopHome,
  () => DesktopUnavailable,
));
