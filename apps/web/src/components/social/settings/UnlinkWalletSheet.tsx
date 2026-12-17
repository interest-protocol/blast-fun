"use client";

import { useEffect, useId, useRef, useState } from "react";

import { Button } from "#web/components/blast-ui/Button.tsx";
import { Sheet, SheetCta, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { publicErrorMessage, withoutDiagnostic } from "#web/lib/errors.ts";

import { WalletChoices, type LinkWallets } from "./LinkWalletSheet";
import styles from "./LinkWalletSheet.module.css";
import type { LinkWalletChoice } from "./link-wallet-flow";
import { UNLINK_FAILED, shortWallet, walletNoun } from "./settings-model";
import type { UnlinkAttempt, UnlinkNeedsMain, UnlinkSigner } from "./use-unlink-wallet";

type Props = Readonly<{
  /** The wallet being unlinked. */
  address: string;
  /** The app of the wallet being unlinked, when known. */
  app: string | null;
  callsign: string;
  /** Known to close the account; when the server cannot say, the action keeps its unlink wording. */
  closesAccount: boolean;
  deleteAccount: boolean;
  /** The installed wallet for the signer's known app; when the wallets have loaded without it, the trader picks the app instead. */
  known: LinkWalletChoice | undefined;
  /** What the unlinked wallet is called in Settings: its app (such as "Slush"), or "External wallet" when no app is known. */
  name: string;
  /**
   * The wallet that signs: the signed-in one (or the Blast wallet, which needs no app), else the unlinked wallet.
   * Without its app the trader picks the app that holds it.
   */
  signer: UnlinkSigner;
  onClose(): void;
  /** Signs and unlinks with the picked wallet, or with the known app (or the Blast wallet) when it is left out; `attempt` lets a dismissal cancel it. */
  onConfirm(choice: LinkWalletChoice | undefined, attempt: UnlinkAttempt): Promise<string | null>;
  /** Reloads the wallet list after it failed to load. */
  onRetry(): void;
  /** This session cannot sign: the sheet names the main wallet's sign-in and only closes. */
  needsMain?: UnlinkNeedsMain | null;
  /** The Sui wallets this browser offers, shown when the app is unknown or not installed: null while they load. */
  wallets: LinkWallets;
}>;

export function UnlinkWalletSheet({ address, app, callsign, closesAccount, deleteAccount, known, name, needsMain, onClose, onConfirm, onRetry, signer, wallets }: Props) {
  const titleId = useId();
  const leadId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const committing = useRef(false);
  // The press in flight: dismissing cancels it while the wallet signs, never once its DELETE is sent.
  const attempt = useRef<UnlinkAttempt | null>(null);
  const [open, setOpen] = useState(true);
  const [pending, setPending] = useState(false);
  // The DELETE is in flight: Cancel cannot stop it, so it shows as disabled.
  const [sending, setSending] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A session that cannot sign looks for no wallet app and offers no signature.
  const { pickApp, findingWallets, offerEveryWallet } = useAppPicker(signer, known, wallets, pending, !needsMain);
  const confirmable = !pickApp && !needsMain;
  const busyLabel = sending ? sendingLabel(closesAccount) : undefined;
  useEffect(() => () => {
    if (attempt.current && !attempt.current.sending) attempt.current.cancelled = true;
  }, []);
  const close = () => {
    if (attempt.current?.sending) return;
    if (attempt.current) attempt.current.cancelled = true;
    setOpen(false);
  };

  async function confirm(choice?: LinkWalletChoice) {
    if (committing.current || !open) return;
    committing.current = true;
    const mine: UnlinkAttempt = { cancelled: false, sending: false, onSend: () => setSending(true) };
    attempt.current = mine;
    setPending(true);
    setPicked(choice?.id ?? null);
    setError(null);
    const failure = await Promise.resolve()
      .then(() => onConfirm(choice ?? known, mine))
      .catch((error) => publicErrorMessage(error, UNLINK_FAILED))
      .finally(() => {
        committing.current = false;
        if (attempt.current === mine) attempt.current = null;
        setPending(false);
        setSending(false);
        setPicked(null);
      });
    if (mine.cancelled) return;
    if (!failure) {
      setOpen(false);
      return;
    }
    setError(failure);
    // The known app may no longer hold the address: offer every wallet.
    if (!choice) offerEveryWallet();
  }

  return (
    <Sheet describedBy={leadId} hasCta initialFocus={() => cancel.current} labelledBy={titleId} onClosed={onClose} onRequestClose={close} open={open}>
      <UnlinkWalletHeading
        address={address}
        app={app}
        callsign={callsign}
        deleteAccount={deleteAccount}
        leadId={leadId}
        name={name}
        needsMain={needsMain}
        pickApp={pickApp}
        signer={signer}
        titleId={titleId}
        wallets={wallets}
      />
      {pickApp ? (
        <WalletChoices
          busyLabel={busyLabel}
          emptyTitle="Install the app that holds it"
          onPick={(choice) => void confirm(choice)}
          onRetry={onRetry}
          signing={picked}
          wallets={wallets}
        />
      ) : null}
      {error ? <p role="alert">{withoutDiagnostic(error)}</p> : null}
      <SheetCta>
        <Button disabled={sending} onClick={close} ref={cancel} size="lg" variant="secondary">{needsMain ? "Close" : "Cancel"}</Button>
        {!pickApp && findingWallets ? <p className={styles.actionStatus} role="status">Finding Sui wallets…</p> : null}
        {confirmable ? (
          <Button
            disabled={findingWallets}
            loading={pending}
            loadingLabel={busyLabel ?? signingLabel(signer, closesAccount)}
            onClick={() => void confirm()}
            size="lg"
            variant="danger"
          >
            {closesAccount ? "Close account" : "Unlink wallet"}
          </Button>
        ) : null}
      </SheetCta>
    </Sheet>
  );
}

/**
 * Whether the trader picks the app that holds the signer: its app is unknown, or not installed here (or the wallet
 * list failed). Once shown, the picker stays (a reload shows its skeleton), so the sheet never flips back to the
 * button; a wallet that registers mid-signature leaves the sheet as it is. The Blast wallet needs no app.
 */
function useAppPicker(signer: UnlinkSigner, known: LinkWalletChoice | undefined, wallets: LinkWallets, pending: boolean, signs: boolean) {
  const [picking, setPicking] = useState(false);
  const appWallet = signs && !signer.blast;
  const wantsPicker = appWallet && (!signer.app || (!pending && wallets !== null && !known));
  if (wantsPicker && !picking) setPicking(true);
  return {
    pickApp: appWallet && (picking || wantsPicker),
    // Only an app wallet waits for this browser's wallet list.
    findingWallets: appWallet && wallets === null,
    /** After a failed signature with the known app; the Blast wallet keeps its button to retry. */
    offerEveryWallet: () => { if (appWallet) setPicking(true); },
  };
}

function signingLabel(signer: UnlinkSigner, closesAccount: boolean): string {
  return signer.blast ? sendingLabel(closesAccount) : `Confirm in ${signer.name}`;
}

function UnlinkWalletHeading({
  address,
  app,
  callsign,
  deleteAccount,
  leadId,
  name,
  needsMain,
  pickApp,
  signer,
  titleId,
  wallets,
}: Pick<Props, "address" | "app" | "callsign" | "deleteAccount" | "name" | "needsMain" | "signer" | "wallets"> &
  Readonly<{ leadId: string; pickApp: boolean; titleId: string }>) {
  const wallet = `${name} ${shortWallet(address)}`;
  const { title, lead } = needsMain
    ? { title: "Use your main wallet", lead: mainWalletLead(needsMain.blast, needsMain.main, wallet) }
    : unlinkCopy(deleteAccount, app, name, wallet, callsign, leadAction(pickApp, wallets, signer, address));
  return <SheetHeading id={titleId} leadId={leadId} title={title} lead={lead} />;
}

function unlinkCopy(deleteAccount: boolean, app: string | null, name: string, wallet: string, callsign: string, action: string) {
  const title = deleteAccount ? "Unlink your only wallet?" : `Unlink ${app ? walletNoun(name) : "wallet"}?`;
  const lead = deleteAccount
    ? `${wallet} is the only wallet on @${callsign}. Without an X or Google sign-in, the account closes and its Season Zero card retires. Funds stay in your wallet.`
    : `Remove ${wallet} from @${callsign}. You can then link it to another Blast account.`;
  return { title, lead: `${lead} ${action}`.trimEnd() };
}

function sendingLabel(closesAccount: boolean): string {
  return closesAccount ? "Closing account" : "Unlinking wallet";
}

/**
 * The lead's last sentence: who signs and what the trader does next, or nothing when the picker shows an alert or
 * install link. The signed-in wallet signs for another wallet, so a lost wallet can still leave.
 */
function leadAction(pickApp: boolean, wallets: LinkWallets, signer: UnlinkSigner, address: string): string {
  if (signer.blast) return "Your Blast wallet confirms it. No gas.";
  const other = signer.address.toLowerCase() !== address.toLowerCase();
  const yours = `your signed-in wallet ${shortWallet(signer.address)}`;
  if (!pickApp) {
    if (wallets === null) return "";
    return other ? `Confirm in ${signer.name} with ${yours}. No gas.` : `${signer.name} asks for one signature, with no gas.`;
  }
  const hasChoices = wallets === null || (wallets !== "unavailable" && wallets.length > 0);
  if (other) return hasChoices ? `Pick the app that holds ${yours} to confirm. No gas.` : `You need ${yours} to confirm.`;
  return hasChoices ? "Pick the app that holds it. Sign with this address to unlink it. No gas needed." : "You need this address to sign the unlink message.";
}

/** Only the main wallet unlinks: this session signed in with another one, so the lead says which sign-in can. */
function mainWalletLead(blast: boolean, main: string | null, wallet: string): string {
  if (blast) return `Only your Blast wallet can unlink ${wallet}. Sign in with X or Google, then unlink it.`;
  if (main) return `Only your main wallet ${shortWallet(main)} can unlink ${wallet}. Sign in with it, then unlink it.`;
  return `Only your account’s main wallet can unlink ${wallet}. Sign in with it, then unlink it.`;
}
