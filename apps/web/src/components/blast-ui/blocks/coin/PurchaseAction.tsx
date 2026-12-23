"use client";

import { useEffect, useRef } from "react";

import { MainAction, type ActionBlock, type MainActionProps } from "../../kit/MainAction.tsx";
import { CoinPrice, type CoinPriceValue } from "./CoinPrice.tsx";

/** What a press on Pay does next: pays the price shown, tries again after a failure, or asks what became of a payment. */
export type PurchasePress = "pay" | "retry" | "check";

/** A press this soon after a press could pay again belongs to the one before it. */
const DOUBLE_TAP_MS = 500;

/**
 * The one button of a purchase form (`BoostForm`, `CoinNameForm`): the price, then the wallet's step, then what to do
 * next. While Pay is off, the button says why. `after` is what is left to do once it is paid.
 */
export function PurchaseAction({ price, signedIn, press, step, after, block = null, waiting = false, onPress, ...props }: Readonly<{
  price: CoinPriceValue;
  signedIn: boolean;
  press: PurchasePress;
  /** What the payment is waiting for: "Approve in your wallet". Empty while nothing runs. */
  step: string;
  /** "Done", once it is paid. */
  after: string | null;
  block?: ActionBlock | null;
  waiting?: boolean;
}> & Pick<MainActionProps, "onPress" | "type" | "aria-describedby">) {
  const paying = signedIn && after === null;
  const harmless = block !== null || press === "check";
  const armedAt = useRef(-Infinity);
  useEffect(() => harmless ? () => { armedAt.current = performance.now(); } : undefined, [harmless]);
  const act = () => {
    if (harmless || performance.now() - armedAt.current >= DOUBLE_TAP_MS) onPress();
  };
  return <MainAction {...props} onPress={act} block={paying ? block : null} waiting={paying && waiting} working={step ? `${step}…` : null}
    verb={after ?? (signedIn ? <PayVerb press={press} price={price} /> : "Sign in")} />;
}

function PayVerb({ press, price }: Readonly<{ press: PurchasePress; price: CoinPriceValue }>) {
  switch (press) {
    case "pay": return <>Pay <CoinPrice price={price} onAccent /></>;
    case "retry": return "Try again";
    case "check": return "Check payment";
  }
}
