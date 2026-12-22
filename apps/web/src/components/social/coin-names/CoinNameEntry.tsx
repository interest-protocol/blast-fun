"use client";

import { useState, type ComponentProps } from "react";

import { tickerStem, type CoinNameOffer } from "@blast/core/modules/social/contracts/coin-names.ts";
import { CoinNameControl } from "#web/components/blast-ui/blocks/coin/CoinNameControl.tsx";
import { CoinNameForm } from "#web/components/blast-ui/blocks/coin/CoinNameForm.tsx";
import { PrivyCoinSignerBridge } from "#web/components/social/coins/signers.tsx";
import { areCoinNamesEnabled } from "#web/lib/site.ts";
import { coinNameUrl, useCoinNamePurchase, useCoinNameRead } from "./use-coin-name.ts";

type NameCoin = ComponentProps<typeof CoinNameForm>["coin"];

/**
 * Wiring only: the read and the purchase hooks around the blast-ui blocks
 * (`CoinNameControl`, `CoinNameForm`), which carry the examples.
 *
 * A coin header's name slot, on every coin page at every stage (a raising
 * presale, a curve coin, a graduated coin): the coin's name, and Get a name.
 * `coin.key` is the key Home reads the coin by (its coin type, or a presale's id). Null
 * while names are off or the ticker has no letters or digits to start a name.
 */
export function coinNameSlot(coin: NameCoin) {
  if (!areCoinNamesEnabled() || tickerStem(coin.symbol) === "") return null;
  return <CoinNameEntry coin={coin} />;
}

function CoinNameEntry({ coin }: Readonly<{ coin: NameCoin }>) {
  const { live, offer, pending } = useCoinNameRead(coin.key);
  const [open, setOpen] = useState(false);
  // Selling paused or the read failed: the button goes, as it would for any unread optional fact.
  const sale = pending || offer
    ? { open, onOpenChange: setOpen, pending, children: open && offer ? <CoinNamePurchase coin={coin} offer={offer} /> : null }
    : null;
  return <CoinNameControl live={live && { name: live.name, url: coinNameUrl(live.name) }} sale={sale} />;
}

function CoinNamePurchase(props: Readonly<{ coin: NameCoin; offer: CoinNameOffer }>) {
  const { bridge, form } = useCoinNamePurchase(props);
  return <>{bridge ? <PrivyCoinSignerBridge onChange={bridge} /> : null}<CoinNameForm {...form} /></>;
}
