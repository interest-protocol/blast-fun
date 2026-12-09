"use client";

import { useEffect, useId, useRef, useState } from "react";

import { Button } from "#web/components/blast-ui/Button.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { Sheet, SheetCta, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { publicErrorMessage } from "#web/lib/errors.ts";

import { WalletChoices } from "./LinkWalletSheet";
import type { LinkWalletChoice, LinkWalletId } from "./link-wallet-flow";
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
  /** What the wallet is called in Settings: its app (such as "Slush"), or "External wallet" when no app is known. */
  name: string;
  onClose(): void;
  /** Signs and unlinks with `app`, or with the known app when it is left out; `attempt` lets a dismissal cancel it. */
  onConfirm(app: string | undefined, attempt: UnlinkAttempt): Promise<string | null>;
}>;

export function UnlinkWalletSheet({ address, app, callsign, closesAccount, deleteAccount, name, onClose, onConfirm }: Props) {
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
  const [picked, setPicked] = useState<LinkWalletId | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Leaving the page mid-attempt dismisses it, so a late wallet reply starts nothing further.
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
      .then(() => onConfirm(choice?.name, mine))
      .catch((error) => publicErrorMessage(error, UNLINK_FAILED))
      .finally(() => {
        committing.current = false;
        if (attempt.current === mine) attempt.current = null;
        setPending(false);
        setSending(false);
        setPicked(null);
      });
    if (mine.cancelled) return;
    if (failure) setError(failure);
    else setOpen(false);
  }

  return (
    <Sheet describedBy={leadId} hasCta initialFocus={() => cancel.current} labelledBy={titleId} onClosed={onClose} onRequestClose={close} open={open}>
      <SheetHeading
        id={titleId}
        leadId={leadId}
        title={deleteAccount ? "Unlink your only wallet?" : `Unlink ${app ? walletNoun(name) : "wallet"}?`}
        lead={`${deleteAccount
          ? `${name} ${shortWallet(address)} is the only wallet on @${callsign}. Without an X or Google sign-in, the account closes and its Season Zero card retires. Funds stay in your wallet.`
          : `Remove ${name} ${shortWallet(address)} from @${callsign}. You can then link it to another Blast account.`} ${app
          ? `${name} asks for one signature, with no gas.`
          : "Pick the app that holds it."}`}
      />
      {app ? null : (
        <WalletChoices
          busyLabel={sending ? sendingLabel(closesAccount) : undefined}
          onPick={(choice) => void confirm(choice)}
          signing={picked}
        />
      )}
      {error ? <p role="alert"><DiagnosticText message={error} /></p> : null}
      <SheetCta>
        <Button disabled={sending} onClick={close} ref={cancel} size="lg" variant="secondary">Cancel</Button>
        {app ? (
          <Button
            loading={pending}
            loadingLabel={closesAccount ? "Closing account" : `Confirm in ${name}`}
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

/** What the picked wallet tile says once the DELETE is sent. */
function sendingLabel(closesAccount: boolean): string {
  return closesAccount ? "Closing account" : "Unlinking wallet";
}
