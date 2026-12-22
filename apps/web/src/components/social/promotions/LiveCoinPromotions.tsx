"use client";

import { useState, type ReactNode } from "react";

import { tickerStem, type CoinNameOffer } from "@blast/core/modules/social/contracts/coin-names.ts";
import type { PromotionOffer } from "@blast/core/modules/social/contracts/promotions.ts";
import { BoostForm } from "#web/components/blast-ui/blocks/coin/BoostForm.tsx";
import { CoinNameForm } from "#web/components/blast-ui/blocks/coin/CoinNameForm.tsx";
import { CoinPromotions, type BoostStatus, type CoinNameStatus } from "#web/components/blast-ui/blocks/coin/CoinPromotions.tsx";
import { PromoteLink } from "#web/components/blast-ui/blocks/coin/PromoteLink.tsx";
import { PrivyCoinSignerBridge } from "#web/components/social/coins/signers.tsx";
import { areCoinNamesEnabled } from "#web/lib/site.ts";
import { isTestQuoteSymbol, isTestQuoteType } from "#web/lib/test-launches.ts";
import { coinNamePrice, coinNameUntil, coinNameUrl, termText, useCoinNamePurchase, useCoinNameRead } from "../coin-names/use-coin-name.ts";
import { promotionPrice, promotionTime } from "./promotion-flow.ts";
import { usePromotion, usePromotionPurchase } from "./use-promotion.ts";

/**
 * A coin whose page has a Promote card, at every stage: a raising presale, a
 * curve coin, a graduated coin, a coin listed from its pool.
 */
export type PromotedCoin = Readonly<{
  /** The key Home reads the coin by: a presale's id, else the coin type. */
  key: string;
  symbol: string;
  iconUrl: string | null;
  coinType?: string;
  /** What it trades in: a test launch cannot be boosted. */
  quoteType?: string | null;
  quoteSymbol?: string | null;
  /** Names are for coins launched on Blast. */
  listed?: boolean;
}>;

/** The keys to read, null for what this coin cannot have: a test launch no boost, a listed coin or a ticker without letters no name. */
function promotionKeys(coin: PromotedCoin) {
  return {
    boost: isTestQuoteType(coin.quoteType) || isTestQuoteSymbol(coin.quoteSymbol) ? null : coin.key,
    name: areCoinNamesEnabled() && !coin.listed && tickerStem(coin.symbol) !== "" ? coin.key : null,
  };
}

/**
 * Wiring only: the reads and the purchases around the blast-ui blocks
 * (`CoinPromotions`, `BoostForm`, `CoinNameForm`), which carry the examples.
 */
export function LiveCoinPromotions({ coin }: Readonly<{ coin: PromotedCoin }>) {
  const boost = useBoostStatus(coin);
  const name = useNameStatus(coin);
  return <CoinPromotions symbol={coin.symbol} boost={boost} name={name} />;
}

/** The header's Promote link and the coin's short link. Nothing while the page has no Promote card. */
export function CoinPromoteLink({ coin }: Readonly<{ coin: PromotedCoin }>) {
  const keys = promotionKeys(coin);
  const { offer, until } = usePromotion(keys.boost);
  const { live } = useCoinNameRead(keys.name);
  if (keys.name === null && !offer && until === null) return null;
  return <PromoteLink name={live && { name: live.name, url: coinNameUrl(live.name) }} />;
}

/** The buying form keeps its offer and stays up while it is open, whatever the reads say next: a payment is never closed under the buyer. */
function useSale<Offer>(offer: Offer | null, price: (offer: Offer) => string, form: (offer: Offer, close: () => void) => ReactNode) {
  const [open, setOpen] = useState(false);
  const [kept, setKept] = useState(offer);
  if (offer !== null && offer !== kept) setKept(offer);
  if (kept === null || (offer === null && !open)) return null;
  return { price: price(kept), open, onOpenChange: setOpen, children: open ? form(kept, () => setOpen(false)) : null };
}

function useBoostStatus(coin: PromotedCoin): BoostStatus | "pending" | null {
  const { pending, offer, until, now, onSale, opensAt } = usePromotion(promotionKeys(coin).boost);
  const sale = useSale(onSale ? offer : null, promotionPrice, (selling, close) => <BoostPurchase coin={coin} offer={selling} onDone={close} />);
  if (pending) return "pending";
  if (!sale && until === null && opensAt === null) return null;
  return {
    sale,
    hours: offer?.hours ?? 24,
    until: until === null ? null : promotionTime(until, now),
    opens: sale || opensAt === null ? null : promotionTime(opensAt, now),
  };
}

function useNameStatus(coin: PromotedCoin): CoinNameStatus | "pending" | null {
  const { live, offer, pending } = useCoinNameRead(promotionKeys(coin).name);
  const sale = useSale(offer, coinNamePrice, (selling) => <CoinNamePurchase coin={coin} offer={selling} />);
  if (pending) return "pending";
  if (!live && !sale) return null;
  return {
    sale,
    live: live && { name: live.name, url: coinNameUrl(live.name), until: coinNameUntil(live.ends_at_ms) },
    example: tickerStem(coin.symbol),
    length: termText(offer?.days ?? 365),
  };
}

function BoostPurchase(props: Readonly<{ coin: PromotedCoin; offer: PromotionOffer; onDone: () => void }>) {
  const { bridge, form } = usePromotionPurchase(props);
  return <>{bridge ? <PrivyCoinSignerBridge onChange={bridge} /> : null}<BoostForm {...form} /></>;
}

function CoinNamePurchase(props: Readonly<{ coin: PromotedCoin; offer: CoinNameOffer }>) {
  const { bridge, form } = useCoinNamePurchase(props);
  return <>{bridge ? <PrivyCoinSignerBridge onChange={bridge} /> : null}<CoinNameForm {...form} /></>;
}
