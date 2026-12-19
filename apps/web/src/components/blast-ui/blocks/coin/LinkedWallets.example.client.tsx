"use client";

import { useState } from "react";
import { KitButton } from "../../kit/KitButton.tsx";
import { KitSheetTrigger } from "../../kit/KitSheet.tsx";
import { HoldersMapSwitch, LinkedCheckRow, LinkedWalletsOverlay, type HoldersView } from "./LinkedWallets.tsx";
import { LINKED_READS, LINKED_UNITS } from "./linked-holders.example-data.ts";

/** The Checks row in each state of its read. */
export function LinkedCheckFrame({ read }: Readonly<{ read: keyof typeof LINKED_READS }>) {
  return <dl><LinkedCheckRow read={LINKED_READS[read]} units={LINKED_UNITS} /></dl>;
}

/** The map behind a plain button. */
export function LinkedOverlayFrame() {
  return <LinkedWalletsOverlay read={LINKED_READS.answered} units={LINKED_UNITS} trigger={<KitSheetTrigger render={<KitButton />}>Possibly linked wallets</KitSheetTrigger>} />;
}

/** The Holders tab's switch on Map, with a stand-in list under it. */
export function HoldersMapFrame({ read = "answered" }: Readonly<{ read?: keyof typeof LINKED_READS }>) {
  const [view, setView] = useState<HoldersView>("map");
  return <HoldersMapSwitch view={view} onView={setView} read={LINKED_READS[read]} units={LINKED_UNITS}><p>Top holders list</p></HoldersMapSwitch>;
}
