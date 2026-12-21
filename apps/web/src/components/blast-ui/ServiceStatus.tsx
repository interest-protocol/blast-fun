"use client";

import { Popover } from "@base-ui/react/popover";
import clsx from "clsx";
import { createContext, type ReactNode, useRef, useState } from "react";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { usePortalContainer } from "#web/components/ui-libraries/portal.ts";
import { Button } from "./Button";
import { SkeletonBox } from "./Skeleton";
import { connectionLabels, HealthReadError, impactLine, priceWarning, useHealthRead, type HealthRead, type PriceStatus } from "./service-status.ts";
import styles from "./ServiceStatus.module.css";

/**
 * The one calm line a page shows instead of empty lists while they are late
 * (an empty list then would say "nothing" when the truth is "not yet").
 * Its marker lets Home hide the sections whose lists came back empty.
 */
export function ListsLate({ className }: Readonly<{ className?: string }>) {
  const client = useAppQueryClient();
  const [trying, setTrying] = useState(false);
  const retry = () => {
    setTrying(true);
    void client.refetchQueries({ type: "active" }).finally(() => setTrying(false));
  };
  return <div className={clsx(styles.late, className)} data-list-empty="">
    <p className={styles.lateText} role="status">Lists are late. Your balances are safe.</p>
    <Button loading={trying} loadingLabel="Trying lists again" onClick={retry} size="sm" variant="ghost">Try again</Button>
  </div>;
}

function serviceIndicator(warning: string | null, pending: boolean, fresh: HealthRead | null) {
  if (warning) return { label: warning, tone: "degraded" };
  if (pending) return { label: "Checking services", tone: "unknown" };
  if (!fresh) return { label: "Status unavailable", tone: "unknown" };
  if (fresh.backend !== "healthy" || fresh.sui.status !== "healthy") return { label: "Service disruption", tone: "degraded" };
  return { label: "Services online", tone: "healthy" };
}

export function useServiceHealth(prices?: PriceStatus, enabled = true) {
  const health = useHealthRead(enabled);
  const fresh = health.data && !health.isError && !health.isStale ? health.data : null;
  const warning = priceWarning(prices);
  const pending = health.isPending && !warning;
  const indicator = serviceIndicator(warning, pending, fresh);
  const connections = health.isPending || fresh ? connectionLabels(fresh) : null;
  const denied = health.error instanceof HealthReadError && health.error.status === 401;
  const impact = connections ? impactLine(fresh?.backend ?? null, fresh?.sui.status ?? null)
    : denied ? "Access required. Reload the page to sign in." : "We can’t check right now.";

  return {
    prices, denied, warning, pending, ...indicator, connections, impact,
    refreshing: health.isFetching, refresh: () => { void health.refetch(); },
  };
}

export type ServiceHealthView = ReturnType<typeof useServiceHealth>;

export const DesktopHealth = createContext<ServiceHealthView | null>(null);

type StatusProps = Readonly<{
  dock?: boolean;
  mobile?: boolean;
  navigation?: boolean;
  popupId?: string;
}>;

export function ServiceStatus({ prices, ...props }: StatusProps & { prices?: PriceStatus }) {
  const status = useServiceHealth(prices);
  return <ServiceStatusButton {...props} status={status} />;
}

/** The phone header and Profile share a single health subscription. */
export function ServiceStatusButton({ dock = false, mobile = false, navigation = false, status, popupId }: StatusProps & { status: ServiceHealthView }) {
  const container = usePortalContainer();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const { warning, pending, label, tone, prices } = status;

  const unavailable = dock && tone === "unknown" && !pending;
  const announcement = dock && <span className="sr-only" role="status">{warning ?? (prices === "Recovered" ? "Prices live" : null)}</span>;
  if (!navigation && !unavailable && tone !== "degraded" && !open && !focused) return <>{announcement}</>;
  const dockLabel = prices === "Last available" ? "Stale launches" : warning ? "Prices delayed" : label;

  return (
    <>{announcement}<div className={dock ? styles.dock : placeClass(navigation, mobile)}>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger ref={trigger} className={styles.trigger} aria-label={`Service status: ${label}`} title={navigation || warning ? undefined : label} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
          {dock ? <span data-tone={tone}>{dockLabel}</span> : <StatusIcon pending={pending} tone={tone} />}
          {dock ? null : <span className={styles.label}>{navigation ? "Service status" : label}</span>}
        </Popover.Trigger>
        <Popover.Portal container={container}>
          <Popover.Positioner sideOffset={8} collisionPadding={16} className={styles.layer}>
            <Popover.Popup id={popupId} className={clsx("k-glass-thick", styles.popup)} onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }} finalFocus={() => {
              if (trigger.current?.getClientRects().length && (navigation || tone === "degraded")) return true;
              return Array.from(document.querySelectorAll<HTMLButtonElement>("[data-more-navigation]"))
                .find((button) => button.getClientRects().length > 0) ?? true;
            }}>
              <Popover.Title className={styles.title}>Service status</Popover.Title>
              <StatusDetails status={status}>
                <Popover.Close render={<Button size="sm" variant="ghost" />}>Close</Popover.Close>
              </StatusDetails>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div></>
  );
}

function placeClass(navigation: boolean, mobile: boolean): string | undefined {
  if (navigation) return styles.navigation;
  if (mobile) return styles.mobile;
  return styles.desktop;
}

export function StatusDetails({ status, children }: Readonly<{ status: ServiceHealthView; children?: ReactNode }>) {
  const { label, warning, connections, impact, denied, prices, refreshing, refresh } = status;
  return <>
    <p className={styles.summary} role={warning ? undefined : "status"}>{label}</p>
    {connections || prices ? <dl className={styles.facts}>
      {prices && <div><dt>Prices</dt><dd className={warning ? styles.warning : undefined}>{prices === "Recovered" ? "Live" : prices}</dd></div>}
      {connections && <>
        <div><dt>Your wait</dt><dd>{connections.you}</dd></div>
        <div><dt>Services</dt><dd>{connections.backend}</dd></div>
        <div><dt>Sui connection</dt><dd>{connections.sui}</dd></div>
      </>}
    </dl> : null}
    {impact ? <p className={styles.impact}>{impact}</p> : null}
    <div className={styles.actions}>
      {denied ? <Button size="sm" onClick={() => window.location.reload()}>Reload</Button>
        : <Button size="sm" loading={refreshing} loadingLabel="Refreshing service status" onClick={refresh}>Refresh</Button>}
      {children}
    </div>
  </>;
}

export function StatusIcon({ pending, tone }: Readonly<{ pending: boolean; tone: string }>) {
  if (pending) return <SkeletonBox className={styles.iconSkeleton} round />;
  const symbols: Record<string, string> = { healthy: "", degraded: "!", unknown: "?" };
  return <span className={styles.icon} data-tone={tone} aria-hidden="true">{symbols[tone]}</span>;
}
