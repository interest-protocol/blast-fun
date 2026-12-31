import clsx from "clsx";
import { useState } from "react";

import { useServiceNotice } from "#web/components/blast-ui/service-notices.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import retryStyles from "#web/components/blast-ui/blocks/home/HomeRetry.module.css";

export function canRetryLaunches(failed: boolean, current: boolean, retained: boolean): boolean {
  return failed && (!current || retained);
}

export function LaunchesFilterFailure({ failed, fetching, hasRows, lane, onRetry, partly, stale }: Readonly<{
  failed: boolean;
  fetching: boolean;
  hasRows: boolean;
  lane: string;
  stale: boolean;
  /** Only some of the filters failed. */
  partly: boolean;
  onRetry: () => Promise<unknown>;
}>) {
  const message = stale ? "Showing older filter results." : partly ? "Some filters failed. The others are on." : hasRows ? "Filters failed. Showing all." : "Filters unavailable.";
  useServiceNotice(failed ? lane + " · " + message : null);
  if (!failed) return null;
  return <div className={retryStyles.filterNotice}>
    <HomeRetry failed fetching={fetching} name={`${lane} filters`} onRetry={onRetry} />
  </div>;
}

/** Keep the same focusable action while refetch puts an empty query back into loading. */
export function HomeRetry({ className, failed, fetching, name, onRetry, waiting = false }: Readonly<{
  className?: string;
  failed: boolean;
  fetching: boolean;
  name: string;
  onRetry: () => Promise<unknown>;
  waiting?: boolean;
}>) {
  const [hadError, setHadError] = useState(failed);
  const visible = failed || (fetching && hadError);
  if (visible !== hadError) setHadError(visible);
  if (!visible) return null;
  return <KitButton
    aria-disabled={waiting || undefined}
    aria-label={waiting ? `Retry ${name} (waiting)` : fetching ? `Retry ${name} (loading)` : `Retry ${name}`}
    className={clsx(className, retryStyles.delayedSpinner)}
    onClick={() => void onRetry()}
    size="sm"
    status={fetching && !waiting ? "busy" : "idle"}
  >Retry</KitButton>;
}
