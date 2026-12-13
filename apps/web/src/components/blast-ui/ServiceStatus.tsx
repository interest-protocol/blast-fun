"use client";

import { Popover } from "@base-ui/react/popover";
import clsx from "clsx";
import { useRef, useState } from "react";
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

function useServiceHealth(prices?: PriceStatus) {
  const health = useHealthRead();
  const fresh = health.data && !health.isError && !health.isStale ? health.data : null;
  const warning = priceWarning(prices);
  const pending = health.isPending && !warning;
  const indicator = serviceIndicator(warning, pending, fresh);
  const connections = health.isPending || fresh ? connectionLabels(fresh) : null;
  const denied = health.error instanceof HealthReadError && health.error.status === 401;
  const impact = connections ? impactLine(fresh?.backend ?? null, fresh?.sui.status ?? null)
    : denied ? "Access required. Reload the page to sign in." : "We can’t check right now.";

  return { health, denied, warning, pending, ...indicator, connections, impact };
}

type StatusProps = Readonly<{
  mobile?: boolean;
  navigation?: boolean;
  corner?: boolean;
  prices?: PriceStatus;
  popupId?: string;
}>;

/** Home's always-visible dot combines the board's price feed with the shared services check. */
export function ServiceStatus({ mobile = false, navigation = false, corner = false, prices, popupId }: StatusProps) {
  const container = usePortalContainer();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const status = useServiceHealth(prices);
  const { warning, pending, label, tone } = status;

  if (!navigation && !corner && tone !== "degraded" && !open && !focused) return null;

  return (
    <div className={placeClass(navigation, corner, mobile)}>
      {corner && <span className="sr-only" role="status">{warning ?? (prices === "Recovered" ? "Prices live" : null)}</span>}
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger ref={trigger} className={styles.trigger} aria-label={`Service status: ${label}`} title={navigation || warning ? undefined : label} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
          <StatusIcon corner={corner} pending={pending} tone={tone} />
          {corner ? null : <span className={styles.label}>{navigation ? "Service status" : label}</span>}
        </Popover.Trigger>
        <Popover.Portal container={container}>
          <Popover.Positioner sideOffset={8} collisionPadding={16} className={styles.layer}>
            <Popover.Popup id={popupId} className={clsx("k-glass-thick", styles.popup)} onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }} finalFocus={() => {
              if (trigger.current?.getClientRects().length && (navigation || corner || tone === "degraded")) return true;
              return Array.from(document.querySelectorAll<HTMLButtonElement>("[data-more-navigation]"))
                .find((button) => button.getClientRects().length > 0) ?? true;
            }}>
              <StatusDetails status={status} prices={prices} />
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

/** Where this status sits: Settings' row, Home's corner, the phone top bar or the desktop rail. */
function placeClass(navigation: boolean, corner: boolean, mobile: boolean): string | undefined {
  if (navigation) return styles.navigation;
  if (corner) return styles.corner;
  if (mobile) return styles.mobile;
  return styles.desktop;
}

function StatusDetails({ status, prices }: Readonly<{ status: ReturnType<typeof useServiceHealth>; prices?: PriceStatus }>) {
  const { label, warning, connections, impact, denied, health } = status;
  return <>
    <Popover.Title className={styles.title}>Service status</Popover.Title>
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
        : <Button size="sm" loading={health.isFetching} loadingLabel="Refreshing service status" onClick={() => { void health.refetch(); }}>Refresh</Button>}
      <Popover.Close render={<Button size="sm" variant="ghost" />}>Close</Popover.Close>
    </div>
  </>;
}

function StatusIcon({ pending, tone, corner }: Readonly<{ pending: boolean; tone: string; corner: boolean }>) {
  if (pending) return <SkeletonBox className={styles.iconSkeleton} round />;
  // In the corner a "?" would sit beside the Hotkeys "?" key cap, so an unknown state is a plain hollow ring there.
  const symbols: Record<string, string> = { healthy: "", degraded: "!", unknown: corner ? "" : "?" };
  return <span className={styles.icon} data-tone={tone} aria-hidden="true">{symbols[tone]}</span>;
}
