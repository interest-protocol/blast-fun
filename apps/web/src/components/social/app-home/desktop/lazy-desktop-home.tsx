import { lazy } from "react";

import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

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
