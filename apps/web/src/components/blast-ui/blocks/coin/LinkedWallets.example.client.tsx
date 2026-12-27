"use client";

import { useMemo, useState } from "react";
import { KitButton } from "../../kit/KitButton.tsx";
import { KitWindowTrigger } from "../../kit/KitWindow.tsx";
import { HoldersMapSwitch, LinkedCheckRow, LinkedWalletsOverlay, LinksBody, type HoldersView } from "./LinkedWallets.tsx";
import { LINKED_DAYS, LINKED_READS, LINKED_UNITS, pastFixture } from "./linked-holders.example-data.ts";

/** The Checks row in each state of its read. */
export function LinkedCheckFrame({ read }: Readonly<{ read: keyof typeof LINKED_READS }>) {
  return <dl><LinkedCheckRow read={LINKED_READS[read]} units={LINKED_UNITS} /></dl>;
}

/** The map behind a plain button. */
export function LinkedOverlayFrame() {
  return <LinkedWalletsOverlay read={LINKED_READS.answered} units={LINKED_UNITS} trigger={<KitWindowTrigger render={<KitButton />}>Possibly linked wallets</KitWindowTrigger>} />;
}

/** The Holders tab's switch on Map, with a stand-in list under it. */
export function HoldersMapFrame({ read = "answered" }: Readonly<{ read?: keyof typeof LINKED_READS }>) {
  const [view, setView] = useState<HoldersView>("map");
  return <HoldersMapSwitch view={view} onView={setView} read={LINKED_READS[read]} units={LINKED_UNITS}><p>Top holders list</p></HoldersMapSwitch>;
}

/** The same switch for a coin with past days, `back` of them before its last one. */
export function HoldersPastFrame({ back, failed = false, read = "answered" }: Readonly<{ back: number | null; failed?: boolean; read?: keyof typeof LINKED_READS }>) {
  const [day, choose] = useState(back === null ? null : LINKED_DAYS.last - back);
  const links = useMemo(() => day === null || failed ? null : pastFixture(day), [day, failed]);
  const days = { ...LINKED_DAYS, day, choose, links, pending: false, failed, retry: () => undefined };
  return <HoldersMapSwitch view="map" onView={() => undefined} read={{ ...LINKED_READS[read], days }} units={LINKED_UNITS}
    activity={<KitButton size="sm">Last 24 hours</KitButton>}><p>Top holders list</p></HoldersMapSwitch>;
}

/** The map by itself, as a page shows it under its own tab. */
export function LinksBodyFrame() {
  return <LinksBody read={LINKED_READS.answered} units={LINKED_UNITS} />;
}
