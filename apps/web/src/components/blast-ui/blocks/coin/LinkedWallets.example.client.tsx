"use client";

import { useState } from "react";
import { KitButton } from "../../kit/KitButton.tsx";
import { KitSheetTrigger } from "../../kit/KitSheet.tsx";
import { HoldersMapSwitch, LinkedCheckRow, LinkedWalletsOverlay, type HoldersView } from "./LinkedWallets.tsx";
import { LINKED_UNITS, linksFixture } from "./linked-holders.example-data.ts";
import type { LinksRead } from "./linked-holders.ts";

/** A fixed read time, so the server and client renders agree. */
const READ_AT = 1_790_235_049_218;
const retry = () => undefined;
const READS = {
  answered: { links: linksFixture([[0, 3, 7, 11], [1, 4, 19], [6, 30]]), updatedAt: READ_AT, pending: false, failed: false, retry },
  none: { links: linksFixture([], 30), updatedAt: READ_AT, pending: false, failed: false, retry },
  loading: { links: null, updatedAt: null, pending: true, failed: false, retry },
  failed: { links: null, updatedAt: null, pending: false, failed: true, retry },
  uncovered: { links: null, updatedAt: READ_AT, pending: false, failed: false, uncovered: true, retry },
} as const satisfies Record<string, LinksRead>;

/** The Checks row in each state of its read. */
export function LinkedCheckFrame({ read }: Readonly<{ read: keyof typeof READS }>) {
  return <dl><LinkedCheckRow read={READS[read]} units={LINKED_UNITS} /></dl>;
}

/** The map behind a plain button. */
export function LinkedOverlayFrame() {
  return <LinkedWalletsOverlay read={READS.answered} units={LINKED_UNITS} trigger={<KitSheetTrigger render={<KitButton />}>Possibly linked wallets</KitSheetTrigger>} />;
}

/** The Holders tab's switch on Map, with a stand-in list under it. */
export function HoldersMapFrame({ read = "answered" }: Readonly<{ read?: keyof typeof READS }>) {
  const [view, setView] = useState<HoldersView>("map");
  return <HoldersMapSwitch view={view} onView={setView} read={READS[read]} units={LINKED_UNITS}><p>Top holders list</p></HoldersMapSwitch>;
}
