"use client";

import { useId, useRef, useState } from "react";

import { Button } from "#web/components/blast-ui/Button.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { Sheet, SheetCta, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { publicErrorMessage } from "#web/lib/errors.ts";

import { UNLINK_FAILED, shortWallet } from "./settings-model";

type Props = Readonly<{
  address: string;
  callsign: string;
  /** Known to close the account; when the server cannot say, the action keeps its unlink wording. */
  closesAccount: boolean;
  deleteAccount: boolean;
  /** What the wallet is called in Settings: its app (such as "Slush"), or "External wallet" when no app is known. */
  name: string;
  onClose(): void;
  onConfirm(): Promise<string | null>;
}>;

export function UnlinkWalletSheet({ address, callsign, closesAccount, deleteAccount, name, onClose, onConfirm }: Props) {
  const titleId = useId();
  const leadId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const committing = useRef(false);
  const [open, setOpen] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    if (!committing.current) setOpen(false);
  };

  async function confirm() {
    if (committing.current || !open) return;
    committing.current = true;
    setPending(true);
    setError(null);
    const failure = await Promise.resolve()
      .then(onConfirm)
      .catch((error) => publicErrorMessage(error, UNLINK_FAILED))
      .finally(() => {
        committing.current = false;
        setPending(false);
      });
    if (failure) setError(failure);
    else setOpen(false);
  }

  return (
    <Sheet describedBy={leadId} hasCta initialFocus={() => cancel.current} labelledBy={titleId} onClosed={onClose} onRequestClose={close} open={open}>
      <SheetHeading
        id={titleId}
        leadId={leadId}
        title={deleteAccount ? "Unlink your only wallet?" : `Unlink ${name}?`}
        lead={deleteAccount
          ? `${name} ${shortWallet(address)} is the only wallet on @${callsign}. Without an X or Google sign-in, the account closes and its Season Zero card retires. Funds stay in your wallet. ${name} asks for one signature, with no gas.`
          : `Remove ${name} ${shortWallet(address)} from @${callsign}. You can then link it to another Blast account. ${name} asks for one signature, with no gas.`}
      />
      {error ? <p role="alert"><DiagnosticText message={error} /></p> : null}
      <SheetCta>
        <Button disabled={pending} onClick={close} ref={cancel} size="lg" variant="secondary">Cancel</Button>
        <Button
          loading={pending}
          loadingLabel={closesAccount ? "Closing account" : `Confirm in ${name}`}
          onClick={() => void confirm()}
          size="lg"
          variant="danger"
        >
          {closesAccount ? "Close account" : "Unlink wallet"}
        </Button>
      </SheetCta>
    </Sheet>
  );
}
