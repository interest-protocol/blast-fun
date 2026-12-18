"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { readCoinLinks, type CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { Segmented } from "#web/components/blast-ui/Segmented.tsx";
import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitDialogHeader, KitDialogPopup } from "#web/components/blast-ui/kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup, KitSheetTrigger } from "#web/components/blast-ui/kit/KitSheet.tsx";
import { SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { LINKED_DIALOG_CLASS, LINKED_TRIGGER_CLASS, LinkedCheckValue, LinkedHolders, linkedHeadline, linkedState, type LinkedState, type LinkedUnits } from "#web/components/blast-ui/blocks/coin/LinkedHolders.tsx";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import type { LinkedCheckState } from "./CoinPageParts.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

/**
 * A coin's possibly linked holders on its page: one Checks row that opens the bubble map, and the
 * Holders tab's List/Map switch. One read (`/api/launchpad/market/coins/<coin>/links`, cached a
 * minute on the CDN and here) serves both; it runs only while one of them is in view.
 */

type LinksRead = Readonly<{ links: CoinLinks | null; updatedAt: number | null; pending: boolean; failed: boolean; retry: () => void }>;

const LINKS_MS = 60_000;

export function useCoinLinks(coinType: string, expected: ExpectedDeployment | null, enabled: boolean): LinksRead {
  const dependencies = useMemo(() => browserMarketDependencies(expected), [expected]);
  const read = useQuery({
    enabled,
    queryKey: ["blast", "public", "coin-links", expected?.network ?? null, coinType] as const,
    queryFn: async () => {
      const answer = await readCoinLinks(coinType, dependencies);
      if (answer.status === "unavailable" || answer.data.kind !== "answer") throw new Error("Linked holders unavailable");
      return answer.data.value;
    },
    staleTime: LINKS_MS,
    retry: false,
    refetchInterval: (query) => (enabled ? pollInterval(LINKS_MS, query) : false),
  }, useAppQueryClient());
  return { links: read.data ?? null, updatedAt: read.dataUpdatedAt || null, pending: read.isPending && enabled, failed: read.isError, retry: () => void read.refetch() };
}

/** Whether `ref`'s element is on screen; reads wait for it. */
function useInView<Element extends HTMLElement>(): [React.RefObject<Element | null>, boolean] {
  const ref = useRef<Element>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, visible];
}

function LinksBody({ read, units }: Readonly<{ read: LinksRead; units: LinkedUnits }>) {
  if (read.links) return <LinkedHolders links={read.links} units={units} updatedAt={read.updatedAt} />;
  if (read.failed) {
    return <EmptyState role="alert" title="Possibly linked wallets couldn’t load" action={<KitButton size="lg" onClick={read.retry}>Retry</KitButton>} />;
  }
  return <SkeletonRegion label="Loading linked wallets"><SkeletonText>Possibly linked wallets hold 0.0% of supply</SkeletonText></SkeletonRegion>;
}

/** The map in a dialog on desktop and a sheet on phones, opened from `trigger`. */
function LinksOverlay({ read, units, trigger, open: held, onOpenChange }: Readonly<{
  read: LinksRead; units: LinkedUnits; trigger: ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void;
}>) {
  const phone = usePhoneLayout();
  const [own, setOwn] = useState(false);
  const open = held ?? own;
  const body = <LinksBody read={read} units={units} />;
  return <KitSheet open={open} onOpenChange={onOpenChange ?? setOwn}>
    {trigger}
    {phone
      ? <KitSheetPopup><KitSheetHeader title="Possibly linked wallets" />{body}</KitSheetPopup>
      : <KitDialogPopup wide className={LINKED_DIALOG_CLASS}><KitDialogHeader title="Possibly linked wallets" />{body}</KitDialogPopup>}
  </KitSheet>;
}

/**
 * The map behind any trigger (the coin header's map button): reads only once opened, sharing the
 * Checks row's cached read. `trigger` is a `KitSheetTrigger`.
 */
export function LinkedWalletsDialog({ coinType, expected, units, trigger }: Readonly<{
  coinType: string; expected: ExpectedDeployment | null; units: LinkedUnits; trigger: ReactNode;
}>) {
  const [open, setOpen] = useState(false);
  const read = useCoinLinks(coinType, expected, open);
  return <LinksOverlay read={read} units={units} trigger={trigger} open={open} onOpenChange={setOpen} />;
}

/**
 * The Checks row: the linked share and cluster count, a press away from the map. `onState` hands the
 * band up so the panel's verdict counts it.
 */
export function LinkedCheck({ coinType, expected, units, onState }: Readonly<{
  coinType: string; expected: ExpectedDeployment | null; units: LinkedUnits; onState: (state: LinkedCheckState) => void;
}>) {
  const [row, visible] = useInView<HTMLDivElement>();
  const read = useCoinLinks(coinType, expected, visible);
  const band: LinkedState | undefined = read.links ? linkedState(read.links) : undefined;
  // Until a figure arrives the verdict waits, also before the row has come into view.
  const state: LinkedCheckState = band ?? (read.failed ? "failed" : "loading");
  useEffect(() => onState(state), [onState, state]);
  return <div ref={row} data-state={band ?? "none"}>
    <dt>Possibly linked</dt>
    <dd>{read.links
      ? <LinksOverlay read={read} units={units} trigger={<KitSheetTrigger render={<ButtonBase className={LINKED_TRIGGER_CLASS} aria-label={`${linkedHeadline(read.links)}. Open the map`} />}><LinkedCheckValue links={read.links} /></KitSheetTrigger>} />
      : read.failed
        ? <ButtonBase className={LINKED_TRIGGER_CLASS} onClick={read.retry}>Retry</ButtonBase>
        : <><span aria-hidden="true">—</span><span className="sr">Loading</span></>}</dd>
  </div>;
}

type HoldersView = "list" | "map";
const VIEWS = [["list", "List"], ["map", "Map"]] as const satisfies readonly (readonly [HoldersView, string])[];

/** The Holders tab with a List/Map switch; the map reads only once chosen. */
export function HoldersWithMap({ coinType, expected, units, children }: Readonly<{
  coinType: string; expected: ExpectedDeployment | null; units: LinkedUnits; children: ReactNode;
}>) {
  const [view, setView] = useState<HoldersView>("list");
  const read = useCoinLinks(coinType, expected, view === "map");
  return <>
    <Segmented label="Holders view" size="sm" options={VIEWS} value={view} onChange={setView} />
    {view === "map" ? <LinksBody read={read} units={units} /> : null}
    {/* The list stays mounted under the map, so its scroll and open rows survive a look at the map. */}
    <div hidden={view === "map"}>{children}</div>
  </>;
}
