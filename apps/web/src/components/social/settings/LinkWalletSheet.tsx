"use client";

import { actionClasses } from "#web/components/blast-ui/control-classes.ts";
import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import clsx from "clsx";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { Button, ButtonLink } from "#web/components/blast-ui/Button.tsx";
import { DiagnosticCode, DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { Sheet, SheetClose, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { SkeletonBox, SkeletonRegion } from "#web/components/blast-ui/Skeleton.tsx";

import { diagnosticMessage } from "#web/lib/errors.ts";

import styles from "./LinkWalletSheet.module.css";
import {
  LINK_COPY,
  LINK_MESSAGES,
  walletMonogram,
  type LinkOutcome,
  type LinkWalletChoice,
} from "./link-wallet-flow";

/**
 * "Link a Sui wallet" (FEATURE-MAP §14.3): a modal sheet over the page
 * (bottom sheet on phones) with every Sui wallet the browser offers, the same
 * list sign-in shows (`wallets`: null while they load, then the list). Choosing one
 * disables the others and shows "Sign in <wallet>" with a spinner while
 * `onPick` connects, signs and links; a cancel or a failure says what
 * happened and lets the person try again. A success closes the sheet, then
 * hands the outcome to `onLinked` (the page toasts and reads `me` again).
 *
 * It is the shared `Sheet` (OA-28 M2: base-ui's `Dialog`, the gate's
 * version 5 motion and pull-down, the layers' stacking, scroll lock and
 * focus return), mounted while the page is linking. Escape is heard on the
 * document, so it still closes the sheet while a wallet signs (the picked
 * button is disabled, and focus falls to `<body>`). Closed again while it
 * closes, it still leaves once and runs every close's callback (OA-31: a
 * wallet linked after Escape is still toasted; the gate's `scrim._closing`).
 */
/** The wallets on offer: null while they load, "unavailable" when the wallet code failed to load. */
export type LinkWallets = readonly LinkWalletChoice[] | "unavailable" | null;

const WALLETS_UNAVAILABLE = "Sui wallets didn't load";

export type LinkWalletSheetProps = Readonly<{
  wallets: LinkWallets;
  onClose(): void;
  onRetry(): void;
  onPick(choice: LinkWalletChoice): Promise<LinkOutcome>;
  onLinked(outcome: Extract<LinkOutcome, { status: "linked" }>): void;
}>;

/**
 * The Sui wallets to pick from, the same list sign-in shows: a skeleton while they load, a retry when the
 * wallet code failed, an install link when there are none. While one signs (`signing`), it shows
 * "Sign in <wallet>" with a spinner and every choice is disabled.
 */
export function WalletChoices({
  busyLabel,
  emptyTitle = "Install a Sui wallet to link it",
  wallets,
  onPick,
  onRetry,
  signing,
}: Readonly<{
  busyLabel?: string;
  /** The install prompt's title when no Sui wallet is installed. */
  emptyTitle?: string;
  wallets: LinkWallets;
  onPick(choice: LinkWalletChoice): void;
  onRetry(): void;
  signing: string | null;
}>) {
  if (wallets === null) {
    return (
      <SkeletonRegion className={styles.wallets} label="Finding Sui wallets">
        <SkeletonBox className={styles.skeleton} />
        <SkeletonBox className={styles.skeleton} />
        <SkeletonBox className={styles.skeleton} />
      </SkeletonRegion>
    );
  }
  if (wallets === "unavailable") {
    return (
      <EmptyState
        action={<Button onClick={onRetry} size="sm" variant="secondary">Try again</Button>}
        compact
        role="alert"
        title={WALLETS_UNAVAILABLE}
      >
        <DiagnosticCode
          generic={WALLETS_UNAVAILABLE}
          message={diagnosticMessage(WALLETS_UNAVAILABLE, { code: "authentication_unavailable" })}
        />
      </EmptyState>
    );
  }
  if (wallets.length === 0) {
    return <EmptyState action={<ButtonLink href="https://slush.app" rel="noopener noreferrer" size="sm" target="_blank" variant="secondary">Get Slush</ButtonLink>} compact role="status" title={emptyTitle} />;
  }
  return (
    <div className={styles.wallets}>
      {wallets.map((choice) => (
        <ButtonBase
          aria-busy={signing === choice.id || undefined}
          className={clsx(actionClasses.outline, styles.wallet)}
          disabled={signing !== null}
          key={choice.id}
          onClick={() => onPick(choice)}
        >
          {signing === choice.id ? (
            <BusyWalletChoice label={busyLabel ?? LINK_COPY.signing(choice.name)} />
          ) : (
            <>
              <WalletMark choice={choice} />
              {choice.name}
            </>
          )}
        </ButtonBase>
      ))}
    </div>
  );
}

function BusyWalletChoice({ label }: Readonly<{ label: string }>) {
  return (
    <>
      <LoadingIndicator label={label} />
      <span aria-hidden="true">{label}</span>
    </>
  );
}

export function LinkWalletSheet({ wallets, onClose, onRetry, onPick, onLinked }: LinkWalletSheetProps) {
  const titleId = useId();
  const [open, setOpen] = useState(true);
  // The closing motion's callbacks: null while open. Closing again joins them.
  const closing = useRef<(() => void)[] | null>(null);
  // They ran (the exit ended); a sheet replaced before then still runs them as it leaves.
  const delivered = useRef(false);
  const mounted = useRef(true);
  const [signing, setSigning] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // The Try again button leaves with its state; keep focus inside the sheet.
  const retry = () => {
    bodyRef.current?.focus();
    onRetry();
  };
  const [message, setMessage] = useState<Readonly<{ tone: "status" | "error"; text: string }> | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Replaced by a fresh sheet while it was leaving (`useLinkWalletSession`): a wallet linked meanwhile is still heard.
      if (!delivered.current) for (const callback of closing.current ?? []) callback();
    };
  }, []);

  const close = useCallback((then?: () => void) => {
    if (closing.current) {
      // Already on its way out: one exit, every callback.
      if (then) closing.current.push(then);
      return;
    }
    closing.current = then ? [then] : [];
    setOpen(false);
  }, []);

  // The sheet is gone: the page unmounts it, then hears every close's callback.
  const closed = () => {
    delivered.current = true;
    const callbacks = closing.current ?? [];
    onClose();
    for (const callback of callbacks) callback();
  };

  const pick = async (choice: LinkWalletChoice) => {
    if (signing) return;
    setSigning(choice.id);
    setMessage(null);
    // onPick reports failures as outcomes; a throw still frees the buttons and says so.
    const outcome: LinkOutcome = await onPick(choice).catch(() => ({ status: "failed" as const, message: diagnosticMessage(LINK_MESSAGES.failed, { code: "request_failed" }) }));
    if (!mounted.current) {
      if (outcome.status === "linked") onLinked(outcome);
      return;
    }
    if (outcome.status === "linked") {
      close(() => onLinked(outcome));
      return;
    }
    setSigning(null);
    setMessage({ tone: outcome.status === "cancelled" ? "status" : "error", text: outcome.message });
  };

  return (
    <Sheet labelledBy={titleId} onClosed={closed} onRequestClose={() => close()} open={open}>
      <SheetClose onClick={() => close()} />
      <SheetHeading id={titleId} lead={LINK_COPY.lead} title={LINK_COPY.title} />
      <div aria-label="Sui wallets" className={styles.body} ref={bodyRef} role="group" tabIndex={-1}>
        <WalletChoices onPick={(choice) => void pick(choice)} onRetry={retry} signing={signing} wallets={wallets} />
      </div>
      {message ? (
        <p className={styles.message} data-tone={message.tone} role={message.tone === "error" ? "alert" : "status"}>
          <DiagnosticText message={message.text} />
        </p>
      ) : null}
    </Sheet>
  );
}

/** The wallet's own Wallet Standard icon (an inline image), else its monogram. */
function WalletMark({ choice }: Readonly<{ choice: LinkWalletChoice }>) {
  if (choice.icon?.startsWith("data:image/")) {
    // Wallet Standard provides an inline image with no optimizable source URL.
    // eslint-disable-next-line @next/next/no-img-element
    return <img alt="" aria-hidden="true" className={styles.icon} draggable={false} height={24} src={choice.icon} width={24} />;
  }
  return (
    <span aria-hidden="true" className={styles.mono}>
      {walletMonogram(choice.name)}
    </span>
  );
}

/**
 * The page's side of the link sheet: mounted while the page is linking.
 * Asked for again while it is still closing (the row under its fading scrim
 * takes presses), a fresh sheet takes its place at once and stays, as the
 * gate's `openLayer` replaces a layer on its way out; the leaving one's
 * `onClose` then changes nothing.
 *
 *     const link = useLinkWalletSession();
 *     <SettingsView onLinkWallet={link.open} … />
 *     {link.session !== null ? <LinkWalletSheet key={link.session} onClose={() => link.closed(link.session)} … /> : null}
 */
export function useLinkWalletSession(): Readonly<{ session: number | null; open: () => void; closed: (session: number | null) => void }> {
  const [session, setSession] = useState<number | null>(null);
  const next = useRef(0);
  const open = useCallback(() => {
    next.current += 1;
    setSession(next.current);
  }, []);
  const closed = useCallback((which: number | null) => setSession((current) => (current === which ? null : current)), []);
  return { session, open, closed };
}
