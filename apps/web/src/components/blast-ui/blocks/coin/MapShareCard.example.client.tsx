"use client";

import { ClientOnly } from "#web/components/ui-libraries/use-hydrated.tsx";
import { crowdedFixture, evidenceFixture, LINKED_DEV, LINKED_UNITS, linksFixture } from "./linked-holders.example-data.ts";
import { MapShare, MapShareCard } from "./MapShareCard.tsx";
import type { MapShareModel } from "./map-share-card.ts";

const links = crowdedFixture();
const whole: MapShareModel = { links, units: LINKED_UNITS, dev: LINKED_DEV, target: { kind: "all" }, url: "https://blast.fun/c/froggy?map=all" };
const CASES = {
  whole,
  group: { ...whole, target: { kind: "group", address: links.clusters[0]!.members[0]! } },
  none: { ...whole, links: linksFixture([], 40), units: { ...LINKED_UNITS, symbol: "SUPERLONGTICKER" } },
} as const satisfies Record<string, MapShareModel>;

/** Drawn in the browser only, as in the app: the layout's last decimals differ between a server and a browser. */
export function MapShareCardExample({ show }: Readonly<{ show: keyof typeof CASES }>) {
  return <ClientOnly fallback={null}><MapShareCard model={CASES[show]} /></ClientOnly>;
}

export function MapShareExample() {
  return <MapShare model={{ ...whole, links: evidenceFixture() }} />;
}
