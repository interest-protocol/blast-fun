"use client";

import { Popover } from "@base-ui/react/popover";
import clsx from "clsx";
import { type ReactNode, type Ref, useMemo, useState } from "react";
import { Notices, Publish, useServiceNotices } from "./service-notices.ts";
import { keyShortcuts, tipWithKey } from "./blocks/home/desktop/hotkeys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { usePortalContainer } from "#web/components/ui-libraries/portal.ts";
import { KitButton } from "./kit/KitButton.tsx";
import { SkeletonBox, SkeletonLine, SkeletonText } from "./Skeleton";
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
    <KitButton loading={trying} loadingLabel="Trying lists again" onClick={retry} size="xs" variant="text">Try again</KitButton>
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
  const notices = useServiceNotices();
  const warning = priceWarning(prices) ?? notices.at(0) ?? null;
  const pending = health.isPending && !warning;
  const indicator = serviceIndicator(warning, pending, fresh);
  const connections = health.isPending || fresh ? connectionLabels(fresh) : null;
  const denied = health.error instanceof HealthReadError && health.error.status === 401;
  const impact = connections ? impactLine(fresh?.backend ?? null, fresh?.sui.status ?? null)
    : denied ? "Access required. Reload the page to sign in." : "We can’t check right now.";

  return {
    prices, denied, pending, notices, ...indicator, connections, impact,
    refreshing: health.isFetching, refresh: () => { void health.refetch(); },
  };
}

export type ServiceHealthView = ReturnType<typeof useServiceHealth>;

export function ServiceNotices({ children }: { children: ReactNode }) {
  const [byId, setById] = useState<ReadonlyMap<string, string>>(() => new Map());
  const publish = useMemo(() => (id: string, message: string | null) => {
    setById(current => {
      const next = new Map(current);
      if (message) next.set(id, message);
      else next.delete(id);
      return next;
    });
  }, []);
  const notices = useMemo(() => [...new Set(byId.values())], [byId]);
  return <Publish value={publish}><Notices value={notices}>{children}</Notices></Publish>;
}

type StatusProps = Readonly<{
  trigger?: Ref<HTMLButtonElement>;
  finalFocus?: Popover.Popup.Props["finalFocus"];
  hotkey?: string;
  mobile?: boolean;
  navigation?: boolean;
  popupId?: string;
}>;

export function ServiceStatus({ prices, ...props }: StatusProps & { prices?: PriceStatus }) {
  const status = useServiceHealth(prices);
  return <ServiceStatusButton {...props} status={status} />;
}

/** The phone header and Profile share a single health subscription. */
export function ServiceStatusButton({ trigger, finalFocus, hotkey, mobile = false, navigation = false, status, popupId }: StatusProps & { status: ServiceHealthView }) {
  const container = usePortalContainer();
  const { pending, label, tone, notices } = status;
  return (
    <div className={placeClass(navigation, mobile)}>
      <Popover.Root>
        <Popover.Trigger ref={trigger} className={styles.trigger} aria-label={`Service status: ${label}`}
          aria-keyshortcuts={hotkey && keyShortcuts(hotkey)} aria-description={notices.join(" ") || undefined} title={tipWithKey("Service status", hotkey)}>
          <StatusIcon pending={pending} tone={tone} />
          {navigation && <span>Service status</span>}
        </Popover.Trigger>
        <Popover.Portal container={container}>
          <Popover.Positioner sideOffset={8} collisionPadding={16} className={styles.layer}>
            <Popover.Popup finalFocus={finalFocus} id={popupId} className={clsx("k-glass-thick", styles.popup)} onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}>
              <Popover.Title className={styles.title}>Service status</Popover.Title>
              <StatusDetails status={status}>
                <Popover.Close render={<KitButton size="xs" variant="text" />}>Close</Popover.Close>
              </StatusDetails>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

function placeClass(navigation: boolean, mobile: boolean): string | undefined {
  if (navigation) return styles.navigation;
  if (mobile) return styles.mobile;
  return styles.desktop;
}

/** A round trip not measured yet, at the size of one. */
const PENDING_TRIP = <SkeletonText>000 ms</SkeletonText>;

export function StatusDetails({ status, children }: Readonly<{ status: ServiceHealthView; children?: ReactNode }>) {
  const { label, pending, connections, impact, denied, prices, refreshing, refresh } = status;
  return <>
    <p className={styles.summary} role="status">{pending ? <SkeletonLine label={label} status={false} /> : label}</p>
    {status.notices.filter(note => note !== label).map(note => <p key={note} className={styles.impact}>{note}</p>)}
    {connections || prices ? <dl className={styles.facts}>
      {prices && <div><dt>Prices</dt><dd className={priceWarning(prices) ? styles.warning : undefined}>{prices === "Recovered" ? "Live" : prices}</dd></div>}
      {connections && <>
        <div><dt>Your wait</dt><dd>{connections.you ?? PENDING_TRIP}</dd></div>
        <div><dt>Services</dt><dd>{connections.backend ?? PENDING_TRIP}</dd></div>
        <div><dt>Sui connection</dt><dd>{connections.sui ?? PENDING_TRIP}</dd></div>
      </>}
    </dl> : null}
    {impact ? <p className={styles.impact}>{impact}</p> : null}
    <div className={styles.actions}>
      {denied ? <KitButton size="xs" onClick={() => window.location.reload()}>Reload</KitButton>
        : <KitButton size="xs" loading={refreshing} loadingLabel="Refreshing service status" onClick={refresh}>Refresh</KitButton>}
      {children}
    </div>
  </>;
}

export function StatusIcon({ pending, tone }: Readonly<{ pending: boolean; tone: string }>) {
  if (pending) return <SkeletonBox className={styles.iconSkeleton} round />;
  const symbols: Record<string, string> = { healthy: "", degraded: "!", unknown: "?" };
  return <span className={styles.icon} data-tone={tone} aria-hidden="true">{symbols[tone]}</span>;
}
