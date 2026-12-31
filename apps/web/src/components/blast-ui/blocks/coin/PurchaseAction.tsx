"use client";

import { useEffect, useRef } from "react";

import { MainAction, type ActionBlock, type MainActionProps } from "../../kit/MainAction.tsx";
import { CoinPrice, type CoinPriceValue } from "./CoinPrice.tsx";

/** What a press on Pay does next: pays the price shown, tries again after a failure, or asks what became of a payment. */
export type PurchasePress = "pay" | "retry" | "check";

/** A press this soon after Pay came back belongs to the press before it: a double tap never pays, or pays for terms nobody read. */
const DOUBLE_TAP_MS = 500;

/**
 * The one button of a purchase form (`BoostForm`, `CoinNameForm`): the price, then the wallet's step, then what to do
 * next. While Pay is off, the button says why. A confirmed payment closes the window, and the corner message tells it.
 */
export function PurchaseAction({ price, signedIn, press, step, block = null, waiting = false, terms, onPress, ...props }: Readonly<{
  price: CoinPriceValue;
  signedIn: boolean;
  press: PurchasePress;
  /** What the payment is waiting for: "Approve in your wallet". Empty while nothing runs. */
  step: string;
  block?: ActionBlock | null;
  waiting?: boolean;
  /** What is bought, besides its price: a press that began on something else pays nothing. */
  terms: string;
}> & Pick<MainActionProps, "onPress" | "aria-describedby">) {
  const pays = signedIn && block === null && step === "" && press !== "check";
  const armedAt = useRef(-Infinity);
  useEffect(() => pays ? undefined : () => { armedAt.current = performance.now(); }, [pays]);
  const act = () => {
    if (!pays || performance.now() - armedAt.current >= DOUBLE_TAP_MS) onPress();
  };
  return <MainAction {...props} terms={[price.amount, price.unit.symbol, terms].join(" ")} onPress={act} block={signedIn ? block : null} waiting={signedIn && waiting} working={step ? `${step}…` : null}
    verb={signedIn ? <PayVerb press={press} price={price} /> : "Sign in"} />;
}

function PayVerb({ press, price }: Readonly<{ press: PurchasePress; price: CoinPriceValue }>) {
  switch (press) {
    case "pay": return <>Pay <CoinPrice price={price} onAccent /></>;
    case "retry": return "Try again";
    case "check": return "Check payment";
  }
}
