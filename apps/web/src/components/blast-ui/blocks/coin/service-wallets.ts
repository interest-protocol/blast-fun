import { SERVICE_KINDS, type ServiceKind } from "@blast/core/modules/launchpad-contract/links.ts";

/**
 * Wallets blast-infra lists as services: Blast's own, burn addresses, routers, exchanges, bridges,
 * gas stations and payouts. Holder lists show them, tagged; the Top 10 figure and the Largest check
 * leave them out. One vocabulary for the links map, the holder lists and the Top 10 label.
 */
export type HolderService = Readonly<{ kind: string; name: string }>;

export const SERVICE_LABELS: Readonly<Record<ServiceKind, string>> = {
  exchange: "Exchange", router: "Router", bridge: "Bridge", gas_station: "Gas station", payout: "Payout", blast: "Blast", service: "Service",
};

function knownKind(kind: string): kind is ServiceKind {
  return (SERVICE_KINDS as readonly string[]).includes(kind);
}

/** The tag's word: the kind's label, or "Service" for a kind this release does not know yet. */
export function serviceWord(kind: string): string {
  return knownKind(kind) ? SERVICE_LABELS[kind] : SERVICE_LABELS.service;
}

/**
 * The word a holder row shows: the kind's short word ("Router", "Blast", "Gas station"), or the
 * service's own name ("Burn address") when the kind is the generic `service` or one this release does
 * not know, since "Service" alone tells a phone user nothing.
 */
export function serviceTagWord(service: HolderService): string {
  return knownKind(service.kind) && service.kind !== "service" ? SERVICE_LABELS[service.kind] : service.name;
}

/** What a screen reader hears after the holder's name: "Router wallet: Cetus Aggregator". */
export function serviceSaid(service: HolderService): string {
  return `${serviceWord(service.kind)} wallet: ${service.name}`;
}

