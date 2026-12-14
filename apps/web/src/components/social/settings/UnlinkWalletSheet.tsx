"use client";

import { useEffect, useId, useRef, useState } from "react";

import { Button } from "#web/components/blast-ui/Button.tsx";
import { Sheet, SheetCta, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { publicErrorMessage, withoutDiagnostic } from "#web/lib/errors.ts";

import { WalletChoices, type LinkWallets } from "./LinkWalletSheet";
import styles from "./LinkWalletSheet.module.css";
import type { LinkWalletChoice } from "./link-wallet-flow";
import { UNLINK_FAILED, shortWallet, walletNoun } from "./settings-model";
import type { UnlinkAttempt } from "./use-unlink-wallet";

type Props = Readonly<{
  address: string;
  /** The wallet app that signs, when known. Without it the trader picks the app that holds the address. */
  app: string | null;
  callsign: string;
  /** Known to close the account; when the server cannot say, the action keeps its unlink wording. */
  closesAccount: boolean;
  deleteAccount: boolean;
  /** The installed wallet for the known app; when the wallets have loaded without it, the trader picks the app instead. */
  known: LinkWalletChoice | undefined;
  /** What the wallet is called in Settings: its app (such as "Slush"), or "External wallet" when no app is known. */
  name: string;
  onClose(): void;
  /** Signs and unlinks with the picked wallet, or with the known app when it is left out; `attempt` lets a dismissal cancel it. */
  onConfirm(choice: LinkWalletChoice | undefined, attempt: UnlinkAttempt): Promise<string | null>;
  /** Reloads the wallet list after it failed to load. */
  onRetry(): void;
  /** The Sui wallets this browser offers, shown when the app is unknown or not installed: null while they load. */
  wallets: LinkWallets;
}>;

export function UnlinkWalletSheet({ address, app, callsign, closesAccount, deleteAccount, known, name, onClose, onConfirm, onRetry, wallets }: Props) {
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
  // Once shown, the picker stays (a reload shows its skeleton), so the sheet never flips back to the button.
  const [picking, setPicking] = useState(false);
  // No known app, or it is not installed here (or the wallet list failed): any wallet that holds the address signs.
  // A wallet that registers mid-signature leaves the sheet as it is.
  const wantsPicker = !app || (!pending && wallets !== null && !known);
  if (wantsPicker && !picking) setPicking(true);
  const pickApp = picking || wantsPicker;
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
    if (!choice) setPicking(true);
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
        pickApp={pickApp}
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
        <Button disabled={sending} onClick={close} ref={cancel} size="lg" variant="secondary">Cancel</Button>
        {!pickApp && wallets === null ? <p className={styles.actionStatus} role="status">Finding Sui wallets…</p> : null}
        {pickApp ? null : (
          <Button
            disabled={wallets === null}
            loading={pending}
            loadingLabel={busyLabel ?? `Confirm in ${name}`}
            onClick={() => void confirm()}
            size="lg"
            variant="danger"
          >
            {closesAccount ? "Close account" : "Unlink wallet"}
          </Button>
        )}
      </SheetCta>
    </Sheet>
  );
}

function UnlinkWalletHeading({
  address,
  app,
  callsign,
  deleteAccount,
  leadId,
  name,
  pickApp,
  titleId,
  wallets,
}: Pick<Props, "address" | "app" | "callsign" | "deleteAccount" | "name" | "wallets"> &
  Readonly<{ leadId: string; pickApp: boolean; titleId: string }>) {
  const title = deleteAccount ? "Unlink your only wallet?" : `Unlink ${app ? walletNoun(name) : "wallet"}?`;
  const wallet = `${name} ${shortWallet(address)}`;
  const lead = deleteAccount
    ? `${wallet} is the only wallet on @${callsign}. Without an X or Google sign-in, the account closes and its Season Zero card retires. Funds stay in your wallet.`
    : `Remove ${wallet} from @${callsign}. You can then link it to another Blast account.`;
  return <SheetHeading id={titleId} leadId={leadId} title={title} lead={`${lead} ${leadAction(pickApp, wallets, name)}`.trimEnd()} />;
}

function sendingLabel(closesAccount: boolean): string {
  return closesAccount ? "Closing account" : "Unlinking wallet";
}

/** The lead's last sentence: what the trader does next, or nothing when the picker shows an alert or install link. */
function leadAction(pickApp: boolean, wallets: LinkWallets, name: string): string {
  if (!pickApp) return wallets === null ? "" : `${name} asks for one signature, with no gas.`;
  const hasChoices = wallets === null || (wallets !== "unavailable" && wallets.length > 0);
  return hasChoices ? "Pick the app that holds it. Sign with this address to unlink it. No gas needed." : "You need this address to sign the unlink message.";
}
