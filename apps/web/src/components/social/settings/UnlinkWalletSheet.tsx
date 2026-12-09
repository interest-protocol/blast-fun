"use client";

import { useId, useRef, useState } from "react";

import { Button } from "#web/components/blast-ui/Button.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { Sheet, SheetCta, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { publicErrorMessage } from "#web/lib/errors.ts";

import { WalletChoices } from "./LinkWalletSheet";
import type { LinkWalletChoice, LinkWalletId } from "./link-wallet-flow";
import { UNLINK_FAILED, shortWallet } from "./settings-model";
import type { UnlinkAttempt } from "./use-unlink-wallet";

type Props = Readonly<{
  address: string;
  /** The wallet app that signs, when known. Without it the trader picks the app that holds the address. */
  app: string | null;
  callsign: string;
  deleteAccount: boolean;
  name: string;
  onClose(): void;
  onConfirm(app: string | undefined, attempt: UnlinkAttempt): Promise<string | null>;
}>;

export function UnlinkWalletSheet({ address, app, callsign, deleteAccount, name, onClose, onConfirm }: Props) {
  const titleId = useId();
  const leadId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const committing = useRef(false);
  const attempt = useRef<UnlinkAttempt | null>(null);
  const [open, setOpen] = useState(true);
  const [pending, setPending] = useState(false);
  const [sending, setSending] = useState(false);
  const [picked, setPicked] = useState<LinkWalletId | null>(null);
  const [error, setError] = useState<string | null>(null);

  function close() {
    if (attempt.current?.sending) return;
    if (attempt.current) attempt.current.cancelled = true;
    setOpen(false);
  }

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

  const signs = app ? `${name} asks for one signature, with no gas.` : "Pick the app that holds it.";

  return (
    <Sheet describedBy={leadId} hasCta initialFocus={() => cancel.current} labelledBy={titleId} onClosed={onClose} onRequestClose={close} open={open}>
      <SheetHeading
        id={titleId}
        leadId={leadId}
        title={deleteAccount ? "Delete Blast account?" : `Unlink ${name} wallet?`}
        lead={deleteAccount
          ? `${name} ${shortWallet(address)} is the only wallet on @${callsign}. Deleting the account hides its Blast profile and retires any Season Zero card. Your funds stay in ${name}. ${signs}`
          : `Remove ${name} ${shortWallet(address)} from @${callsign}. You can then link it to another Blast account. ${signs}`}
      />
      {app ? null : <WalletChoices onPick={(choice) => void confirm(choice)} signing={picked} />}
      {error ? <p role="alert"><DiagnosticText message={error} /></p> : null}
      <SheetCta>
        <Button disabled={sending} onClick={close} ref={cancel} size="lg" variant="secondary">Cancel</Button>
        {app
          ? (
            <Button
              loading={pending}
              loadingLabel={deleteAccount ? "Deleting Blast account" : `Unlinking ${name} wallet`}
              onClick={() => void confirm()}
              size="lg"
              variant="danger"
            >
              {deleteAccount ? "Delete account and unlink" : "Unlink wallet"}
            </Button>
          )
          : null}
      </SheetCta>
    </Sheet>
  );
}
