import type { ReactNode } from "react";

import { isBurnAddress } from "@blast/core/lib/sui/burn-address.ts";
import { saleShare } from "@blast/core/modules/presale/presentation.ts";
import type { SocialPresaleDetail, SocialPresaleRecipient } from "@blast/core/web/contracts/presales.ts";
import { NO_VALUE, atomsValue, bpsShare, qty } from "@blast/core/web/format.ts";
import type { AllocationPortion } from "#web/components/blast-ui/blocks/coin/AllocationDonut.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";

/*
 * Where a presale's coins and its money go, as the shares of a ring. The presale page and the launched coin's page draw
 * the same ones, so a wallet has one name on both.
 */

type Sale = SocialPresaleDetail["presale"];
export type SaleTerms = NonNullable<SocialPresaleDetail["terms"]>;

/** An amount of the sale's coin: "450M MRDN". */
export function supplyText(sale: Sale, atoms: string): string {
  const count = atomsValue(atoms, sale.sale_decimals);
  return count === null ? NO_VALUE : `${qty(count)} ${sale.symbol.replace(/^\$/, "")}`;
}

/** The supply's size, then `burnable` or `fixed supply` once the terms read says which (R3-90). */
export function supplyCaption(supply: string, burnable: boolean | null): string {
  return burnable === null ? supply : `${supply}, ${burnable ? "burnable" : "fixed supply"}`;
}

/** A share in the legend, its amount one tap away. */
function shareValue(bps: number, amount: string, what: string) {
  return <CopyValue value={amount} label={what}>{bpsShare(bps)}</CopyValue>;
}

/**
 * Every wallet the creator picked is "Team": the contract knows a wallet and not whose it is. Several are numbered, a
 * wallet the same on both rings.
 */
function recipientNames({ supply, raise }: SaleTerms): (address: string) => string {
  const picked = [...new Set([...supply.recipients, ...raise.recipients].map(({ address }) => address))].filter((address) => !isBurnAddress(address));
  return (address) => {
    if (isBurnAddress(address)) return "Burned";
    return picked.length > 1 ? `Team ${picked.indexOf(address) + 1}` : "Team";
  };
}

/** A recipient in a ring, by its name; a tap copies its address. */
function recipientPortion({ address, bps }: SocialPresaleRecipient, index: number, name: string, value: ReactNode, note = ""): AllocationPortion {
  return {
    key: `recipient-${index}`, name, tone: "other", bps, value,
    label: <CopyAddress copyLabel="Copy wallet address" fullValueTip inline name={`${name}${note}`} value={address} />,
  };
}

const shown = (portions: readonly AllocationPortion[]): readonly AllocationPortion[] => portions.filter(({ bps }) => bps > 0);

/** Who gets the supply: presale buyers, the pool, the team, then Blast. */
export function supplyPortions(sale: Sale, terms: SaleTerms): readonly AllocationPortion[] {
  const { participants, liquidity, recipients, protocol } = terms.supply;
  const nameOf = recipientNames(terms);
  const share = ({ bps, amount }: Readonly<{ bps: number; amount: string }>, what: string) => shareValue(bps, supplyText(sale, amount), what);
  return shown([
    { key: "buyers", name: "Buyers", label: "Presale buyers", tone: "public", bps: participants.bps, value: share(participants, "Presale buyers' tokens") },
    { key: "pool", name: "Pool", label: "Liquidity pool", tone: "pool", bps: liquidity.bps, value: share(liquidity, "Liquidity pool tokens") },
    ...recipients.map((recipient, index) => recipientPortion(recipient, index, nameOf(recipient.address), share(recipient, `${nameOf(recipient.address)} tokens`))),
    { key: "blast", name: "Blast", tone: "blast", bps: protocol.bps, value: share(protocol, "Blast tokens") },
  ]);
}

/** Who gets the raise at its target: the pool, the team, then Blast. */
export function raisePortions(sale: Sale, terms: SaleTerms): readonly AllocationPortion[] {
  const { pool_bps: pool, recipients, protocol } = terms.raise;
  const nameOf = recipientNames(terms);
  const share = (bps: number, what: string) => shareValue(bps, saleShare(sale, sale.target_usd, sale.target_atoms, bps), what);
  return shown([
    { key: "pool", name: "Pool", label: "Liquidity pool", tone: "pool", bps: pool, value: share(pool, "Liquidity pool share of the raise") },
    ...recipients.map((recipient, index) => recipientPortion(recipient, index, nameOf(recipient.address), share(recipient.bps, `${nameOf(recipient.address)} share of the raise`), recipient.vesting ? ", vests" : "")),
    { key: "blast", name: "Blast", label: "Blast fee", tone: "blast", bps: protocol.bps, value: share(protocol.bps, "Blast fee") },
  ]);
}
