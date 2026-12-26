"use client";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { MainAction } from "#web/components/blast-ui/kit/MainAction.tsx";
import { buyVerb, STOPPED } from "#web/components/social/commit/commit-button.ts";
import { useHeldBlast } from "#web/components/social/commit/use-held-blast.ts";
import { useOpenSignIn, useSignInGate } from "#web/components/social/SignInGate.tsx";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";

import { cx } from "./cx";
import { heldTargetOfSale } from "./held-target";
import type { SaleAction, Words } from "./sale-screen";
import { useLockedBlock, type SaleScreenRead } from "./use-sale-screen";

type Sale = SocialPresaleDetail["presale"];

const nothing = () => {};

/** Opens the buy form. Signed in it is also hold to blast (R3-13): a hold charges an amount within the wallet's coins and buys on release. */
function BuyButton({ sale, onOpen, holds }: Readonly<{ sale: Sale; onOpen: () => void; holds: boolean }>) {
  const gate = useSignInGate();
  const held = useHeldBlast(holds && gate.signedIn && !gate.sessionPending ? heldTargetOfSale(sale) : null);
  return <KitButton aria-busy={held.blasting || undefined} aria-label={held.ariaLabel} block className={held.className} data-charge-level={held.chargeLevel}
    onClick={onOpen} size="xl" variant="primary" wrap {...held.holdProps}>
    {held.label(buyVerb(sale.symbol))}
  </KitButton>;
}

function BlockedButton({ words, now }: Readonly<{ words: Words; now: number }>) {
  return <MainAction block={useLockedBlock(words, now)} onPress={nothing} verb="Buy" />;
}

function SaleAct({ action, sale, now, read, onOpen, holds }: Readonly<{ action: SaleAction; sale: Sale; now: number; read: Pick<SaleScreenRead, "retry" | "retrying">; onOpen: () => void; holds: boolean }>) {
  const signIn = useOpenSignIn();
  switch (action.kind) {
    case "buy":
      return <BuyButton holds={holds} onOpen={onOpen} sale={sale} />;
    case "sign_in":
      return <MainAction onPress={signIn} verb={STOPPED.signIn} />;
    case "waiting":
      return <MainAction onPress={nothing} verb={buyVerb(sale.symbol)} waiting={STOPPED.checking} />;
    case "retry":
      return <MainAction onPress={read.retry} verb="Try again" working={read.retrying ? STOPPED.checking : null} />;
    case "blocked":
      return <BlockedButton now={now} words={action.words} />;
  }
}

/** The page's main button where there is no buy form beside it: what the viewer can do now, or why they cannot. */
export function SaleButton({ sale, now, read, onOpen, holds }: Readonly<{
  sale: Sale;
  now: number;
  read: SaleScreenRead;
  onOpen: () => void;
  /** Off while the sale's own times are read again. */
  holds: boolean;
}>) {
  const { action } = read.screen;
  if (action === null) return null;
  return <div className={cx("m-commitbar onSale")}>
    <SaleAct action={action} holds={holds} now={now} onOpen={onOpen} read={read} sale={sale} />
  </div>;
}
