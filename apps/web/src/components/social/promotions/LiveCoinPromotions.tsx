"use client";

import { useEffect, useEffectEvent, useState, type ReactNode } from "react";

import { tickerStem } from "@blast/core/modules/social/contracts/coin-names.ts";
import { BoostForm } from "#web/components/blast-ui/blocks/coin/BoostForm.tsx";
import { CoinNameForm } from "#web/components/blast-ui/blocks/coin/CoinNameForm.tsx";
import { CoinPromotions, type BoostStatus, type CoinNameStatus } from "#web/components/blast-ui/blocks/coin/CoinPromotions.tsx";
import type { CoinPriceValue } from "#web/components/blast-ui/blocks/coin/CoinPrice.tsx";
import { CoinNameLink, PromoteLink } from "#web/components/blast-ui/blocks/coin/PromoteLink.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { PrivyCoinSignerBridge } from "#web/components/social/coins/signers.tsx";
import { coinNameUrl } from "#web/lib/coin-link.ts";
import { coinNameUntil, termText, useCoinNameDraft, useCoinNamePurchase, useCoinNameRead } from "../coin-names/use-coin-name.ts";
import { useSocialViewer } from "../SignInGate.tsx";
import { promotionKeys, type PromotedCoin } from "./promoted-coin.ts";
import { PROMOTION_PLACES, promotionPrice, promotionTime } from "./promotion-flow.ts";
import { useBoostAttempt, useBoostPayment, usePromotion, usePromotionPurchase } from "./use-promotion.ts";

/**
 * Wiring only: the reads and the purchases around the blast-ui blocks
 * (`CoinPromotions`, `BoostForm`, `CoinNameForm`), which carry the examples.
 */
export function LiveCoinPromotions({ coin }: Readonly<{ coin: PromotedCoin }>) {
  return <OwnedPromotions key={useOwner(coin.key)} coin={coin} />;
}

/** Changes with the coin and with the account, so an open form and its offer never pass to another. Signing in keeps them, and so does a session still loading. */
function useOwner(coinKey: string): number {
  const { callsign, sessionPending, signedIn } = useSocialViewer();
  const viewer = sessionPending || (signedIn && !callsign) ? undefined : callsign;
  const [owner, setOwner] = useState({ coinKey, viewer, turn: 0 });
  const moved = coinKey !== owner.coinKey;
  if (moved || (viewer !== undefined && viewer !== owner.viewer)) {
    setOwner({ coinKey, viewer: viewer === undefined ? owner.viewer : viewer, turn: moved || owner.viewer ? owner.turn + 1 : owner.turn });
  }
  return owner.turn;
}

function OwnedPromotions({ coin }: Readonly<{ coin: PromotedCoin }>) {
  const boost = useBoostStatus(coin);
  const name = useNameStatus(coin);
  return <CoinPromotions symbol={coin.symbol} boost={boost} name={name} />;
}

/** The header's Promote button. It holds its place while the page does not know yet, and is nothing on a page with no Promote card. */
export function CoinPromoteLink({ coin }: Readonly<{ coin: PromotedCoin }>) {
  const keys = promotionKeys(coin);
  const { until, onSale, opensAt, pending: boostPending } = usePromotion(keys.boost);
  const { live, offer, pending } = useCoinNameRead(keys.name);
  const boost = until !== null || onSale || opensAt !== null;
  if (boost || live || offer || pending) return <PromoteLink />;
  return boostPending ? <PromoteLink held /> : null;
}

/** The coin's bought name beside its address, while it is paid for. */
export function LiveCoinName({ coin }: Readonly<{ coin: PromotedCoin }>) {
  const { live } = useCoinNameRead(promotionKeys(coin).name);
  return live ? <CoinNameLink name={live.name} url={coinNameUrl(live.name)} /> : null;
}

/**
 * The buying form keeps its offer and stays up while it is open, whatever the reads say next: only the buyer or a
 * confirmed payment closes it, and then the corner message tells what was bought. `held` keeps a closed form within
 * reach too.
 */
function useSale<Offer>(offer: Offer | null, price: (offer: Offer) => CoinPriceValue, form: (offer: Offer, close: () => void) => ReactNode, { onToggle, held = false }: Readonly<{
  onToggle: (open: boolean) => void;
  held?: boolean;
}>) {
  const [open, setOpen] = useState(false);
  const [kept, setKept] = useState(offer);
  if (offer !== null && offer !== kept) setKept(offer);
  if (kept === null || (offer === null && !open && !held)) return null;
  const show = (next: boolean) => {
    setOpen(next);
    onToggle(next);
  };
  return { price: price(kept), open, onOpenChange: show, children: open ? form(kept, () => show(false)) : null };
}

function useBoostStatus(coin: PromotedCoin): BoostStatus | "pending" | null {
  const toast = useToast();
  const { boost } = promotionKeys(coin);
  const reads = usePromotion(boost);
  const payment = useBoostPayment(boost);
  const attempt = useBoostAttempt(payment, reads);
  const { pending, offer, until, now, onSale, opensAt } = reads;
  const sale = useSale(onSale ? offer : null, promotionPrice, (selling) => <BoostPurchase coin={coin} offer={selling} sale={reads} payment={payment} attempt={attempt} />,
    { onToggle: attempt.forget });
  const { paidUntil } = payment;
  const [asked, setAsked] = useState(false);
  const confirmPaid = useEffectEvent((end: number) => {
    const waitedFor = asked || sale?.open === true;
    if (sale?.open) sale.onOpenChange(false);
    const over = end <= Date.now();
    // A boost that ran its time while its buyer was away is no news, but one who just asked about the payment gets an answer.
    if (!payment.seen() || (over && !waitedFor)) return;
    toast(`$${coin.symbol} ${over ? "was boosted" : "boosted"}`, { id: `boost:${payment.digest ?? end}`, sub: `Until ${promotionTime(end, Date.now())}`, transaction: { digest: payment.digest, status: "confirmed" } });
  });
  useEffect(() => {
    if (paidUntil !== null) confirmPaid(paidUntil);
  }, [paidUntil]);
  if (pending) return "pending";
  // A payment without an answer can always be checked, whatever is on sale.
  const check = payment.open || (payment.lost && !sale) ? { busy: payment.checking, onCheck: () => { setAsked(true); void payment.check(); } } : null;
  if (!sale && !check && until === null && opensAt === null) return null;
  return {
    sale,
    check,
    // A boost that runs on while sales are closed has no offer to read these from, and shows neither.
    terms: offer ? `${PROMOTION_PLACES} for ${offer.hours} hours` : "",
    more: offer ? `Add ${offer.hours}h` : "",
    until: until === null ? null : promotionTime(until, now),
    opens: sale || opensAt === null ? null : promotionTime(opensAt, now),
  };
}

function useNameStatus(coin: PromotedCoin): CoinNameStatus | "pending" | null {
  const { live, offer, pending } = useCoinNameRead(promotionKeys(coin).name);
  const draft = useCoinNameDraft(coin.symbol);
  const sale = useSale(offer, promotionPrice, (selling, close) => <CoinNamePurchase coin={coin} offer={selling} onSale={offer !== null} draft={draft} onBought={close} />,
    { onToggle: (opened) => { if (!opened) draft.leave(); }, held: draft.unseen });
  if (pending) return "pending";
  if (!live && !sale) return null;
  return {
    sale,
    live: live && { name: live.name, url: coinNameUrl(live.name), until: coinNameUntil(live.ends_at_ms) },
    example: tickerStem(coin.symbol),
    length: termText(offer?.days ?? 365),
  };
}

function BoostPurchase(props: Parameters<typeof usePromotionPurchase>[0]) {
  const { bridge, form } = usePromotionPurchase(props);
  return <>{bridge ? <PrivyCoinSignerBridge onChange={bridge} /> : null}<BoostForm {...form} /></>;
}

function CoinNamePurchase(props: Parameters<typeof useCoinNamePurchase>[0]) {
  const { bridge, form } = useCoinNamePurchase(props);
  return <>{bridge ? <PrivyCoinSignerBridge onChange={bridge} /> : null}<CoinNameForm {...form} /></>;
}
