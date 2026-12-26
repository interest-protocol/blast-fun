"use client";
import clsx from "clsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";

import { WalletIcon } from "#web/components/blast-ui/Icons.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { SUI_ADDRESS_PLACEHOLDER, SUI_NAME_LOOKUP_LABEL, useSuiAddressLookup } from "#web/lib/sui-address-input.ts";
import type { CreationInput } from "#web/lib/vesting/creation-model.ts";
import styles from "#web/components/blast-ui/blocks/vesting/Creation.module.css";
import { PermanentNotice } from "./PermanentNotice.tsx";

type AddressField = "beneficiary" | "refund" | "capRecipient";
export function WalletAddressField({
  form,
  field,
  label,
  help,
  permanent,
}: Readonly<{
  form: {
    draft: CreationInput;
    wallet: { wallet: string | null };
    update(patch: Partial<CreationInput>): void;
    touch(field: string): void;
    issue: { field: string; message: string } | null;
  };
  field: AddressField;
  label: string;
  /** Only for a choice that needs a caution; a clear label needs no line under it. */
  help?: string;
  /** The field can never change after creation: its help reads as a caution with this title. */
  permanent?: string;
}>) {
  const address = form.wallet.wallet;
  const value = form.draft[field];
  const destination = useSuiAddressLookup(value, (resolved) => form.update({ [field]: resolved }));
  const findingAddress = destination.status === "pending";
  const own = !!address && value.trim().toLowerCase() === address.toLowerCase();
  const error = destination.name ? destination.error : form.issue?.field === field ? destination.refusal ?? form.issue.message : null;
  const short = (text: string) => `${text.slice(0, 8)}…${text.slice(-6)}`;
  return (
    <div className={styles.walletField}>
      <div className={styles.walletLabel}>
        <label htmlFor={`vesting-${field}`}>{label}</label>
        <KitButton
          type="button"
          variant="line" size="sm"
          disabled={!address}
          title={address ? undefined : "Connect a wallet first"}
          onClick={() => {
            destination.invalidate();
            form.update({ [field]: address! });
          }}
        >
          <WalletIcon /> Use connected wallet
        </KitButton>
      </div>
      <TextField
        id={`vesting-${field}`}
        value={value}
        onChange={(event) => {
          destination.invalidate();
          form.update({ [field]: event.target.value });
        }}
        onBlur={(event) => {
          destination.lookup(event.currentTarget.value);
          form.touch(field);
        }}
        onKeyDown={destination.onKeyDown}
        autoCapitalize="off"
        autoComplete="off"
        spellCheck={false}
        placeholder={SUI_ADDRESS_PLACEHOLDER}
        aria-invalid={!!error || undefined}
        aria-describedby={clsx((own || help || findingAddress) && `vesting-${field}-help`, error && `vesting-${field}-error`) || undefined}
      />
      <FieldHelp id={`vesting-${field}-help`} own={own ? short(address!) : null} help={help} permanent={permanent} finding={findingAddress} />
      <span aria-live="polite" className={error ? styles.fieldError : undefined} hidden={!error} id={`vesting-${field}-error`}>
        {error ? <DiagnosticText message={error} /> : null}
      </span>
      <span className="sr-only" role="status">{destination.confirmation}</span>
    </div>
  );
}

/** Under the field: whose wallet it is, then the help, a caution when the choice is permanent. */
function FieldHelp({ id, own, help, permanent, finding }: Readonly<{ id: string; own: string | null; help?: string; permanent?: string; finding: boolean }>) {
  const lookup = finding ? <> <LoadingIndicator label={SUI_NAME_LOOKUP_LABEL} /></> : null;
  if (permanent) return <>
    {own ? <p className={styles.ownWallet}>Your wallet · {own}</p> : null}
    <PermanentNotice id={id} title={permanent}>{help}{lookup}</PermanentNotice>
  </>;
  // The line keeps its place, so finding a name or your own wallet moves nothing below.
  return <p className={styles.helpLine} id={id}>
    {own ? <span className={styles.ownWallet}>Your wallet · {own}</span> : null}
    {own && help ? ". " : null}{help}{lookup}
  </p>;
}
