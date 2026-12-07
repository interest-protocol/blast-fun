import clsx from "clsx";
import { useState } from "react";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import retryStyles from "#web/components/blast-ui/blocks/home/HomeRetry.module.css";

export function LaunchesStaleNotice({ visible, className }: Readonly<{ visible: boolean; className?: string }>) {
  return visible ? <p className={clsx("k-row-sub", className)} role="status">Showing last available launches</p> : null;
}

export function TrendingDetailsNotice({ visible, stale }: Readonly<{ visible: boolean; stale: boolean }>) {
  if (!stale && !visible) return null;
  return <p className="k-row-sub" role="status">{stale ? "Showing last available rankings" : "Live rankings. Market details unavailable."}</p>;
}

export function canRetryLaunches(failed: boolean, current: boolean, retained: boolean): boolean {
  return failed && (!current || retained);
}

export function LaunchesFilterFailure({ failed, fetching, hasRows, lane, onRetry, stale }: Readonly<{
  failed: boolean;
  fetching: boolean;
  hasRows: boolean;
  lane: string;
  stale: boolean;
  onRetry: () => Promise<unknown>;
}>) {
  if (!failed) return null;
  const message = stale ? "Showing older filter results." : hasRows ? "Filters failed. Showing all." : null;
  return <div className={retryStyles.filterNotice}>
    {message ? <p className="k-row-sub" role="status">{message}</p> : null}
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
