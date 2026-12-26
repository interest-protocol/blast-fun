"use client";

import { useId, useRef, type ReactNode } from "react";

import { useRowKeys } from "#web/components/ui-libraries/use-row-keys.ts";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { FactRows, type FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { CloseIcon, PlusIcon } from "#web/components/blast-ui/Icons.tsx";
import { walletLabel, type FieldType } from "#web/components/social/create/create-field-model.ts";
import { focusNextFrame } from "#web/lib/deferred-focus.ts";
import { memeAtomicSupply } from "@interest-protocol/blast-sdk/launchpad/template";
import {
  LAUNCH_CREATOR_RECIPIENT_MAX,
  LAUNCH_MAX_RECIPIENTS,
  pct,
  launchAmountDecimals,
  launchCreatorFeeRecipient,
  launchSplit,
  type LaunchDraft,
  type LaunchRecipient,
} from "@blast/core/modules/social/launch/model.ts";

import { cx, createSlots } from "../create/cx";
import { CrErr, CrField, CrIn, CrMessage, CrSeg } from "../create/fields";
import { compact } from "./launch-format";
import { launchStore, typeLaunchField } from "./launch-store";
import { shown, type Form } from "./launch-form-model";
import { EDITING_RIGHTS } from "./launch-review-rows.tsx";
import styles from "./launch-card.module.css";

type ListKey = "recipients" | "fee_recipients";

function setPath(draft: LaunchDraft, path: string, value: unknown): LaunchDraft {
  const [head, index, key] = path.split(".");
  if (index === undefined) return { ...draft, [head!]: value } as LaunchDraft;
  const list = [...draft[head as ListKey]];
  list[Number(index)] = { ...list[Number(index)]!, [key!]: value };
  return { ...draft, [head!]: list };
}

function valueAt(draft: LaunchDraft, path: string): string | number {
  const [head, index, key] = path.split(".");
  if (index === undefined) return draft[head as keyof LaunchDraft] as string | number;
  return draft[head as ListKey][Number(index)]![key as keyof LaunchRecipient];
}

export function Field(props: Readonly<{ form: Form; path: string; type: FieldType; label: string; id?: string; placeholder?: string; maxLength?: number; pre?: ReactNode; suf?: ReactNode; className?: string; normalize?: (value: string) => string; describedBy?: string; size?: "md" | "lg"; note?: ReactNode }>) {
  const { form, path, normalize } = props;
  const error = shown(form, path);
  return (
    <CrIn
      addressError={props.type === "addr" ? error : undefined}
      addressNote={props.note}
      showLookupError={form.state.reviewed}
      bad={error !== ""}
      className={props.className}
      describedBy={props.describedBy}
      id={props.id}
      key={props.type === "addr" ? `${form.state.accountId}:${form.state.draftId}` : undefined}
      label={props.label}
      maxLength={props.maxLength}
      onLeave={(left) => launchStore.touch(left)}
      onValue={(value) => typeLaunchField(path, (draft) => setPath(draft, path, normalize && typeof value === "string" ? normalize(value) : value))}
      path={path}
      placeholder={props.placeholder}
      pre={props.pre}
      precision={props.type === "money" ? launchAmountDecimals(form.state.draft.quote_type) : undefined}
      required={path === "name" || path === "symbol" || undefined}
      size={props.size ?? "lg"}
      suf={props.suf}
      type={props.type}
      value={valueAt(form.state.draft, path) ?? ""}
    />
  );
}

/** What a wallet's share comes to and when it arrives. */
function shareNote({ draft }: Form["state"], list: ListKey, bps: number): string {
  if (list === "fee_recipients") return bps > 0 ? `${pct(bps)} of the pool fees` : "Paid from every trade in the pool";
  if (!(bps > 0)) return "Paid at graduation";
  const supply = Number(memeAtomicSupply(draft.decimals)) / 10 ** draft.decimals;
  return `${compact((supply * bps) / 10_000)} ${draft.symbol || "tokens"} at graduation`;
}

/** Wallets that share something, a line each. The contract pays 16 at most, and what is left over of the supply takes one of those places. */
export function RecipientRows({ form, list, label, add, error }: Readonly<{ form: Form; list: ListKey; label: string; add: string; error: string }>) {
  const { draft } = form.state;
  const rows = draft[list];
  const rowKeys = useRowKeys(rows.length);
  const keyedRows = rows.map((row, index) => ({ row, rowKey: rowKeys.keys[index] }));

  function remove(index: number): void {
    rowKeys.drop(index);
    launchStore.edit((now) => ({ ...now, [list]: now[list].filter((_, at) => at !== index) }));
  }

  function append(): void {
    // The last place is only free once nothing is left over, so that wallet starts with all of it.
    const last = list === "recipients" && rows.length === LAUNCH_MAX_RECIPIENTS - 1;
    const bps = last ? launchSplit(draft, form.rules).unallocated_bps : 0;
    launchStore.edit((now) => ({ ...now, [list]: [...now[list], { label: "", address: "", bps }] }));
    focusNextFrame(() => document.querySelector<HTMLElement>(`[data-f="${list}.${rows.length}.label"]`));
  }

  return (
    <div className={styles.wallets}>
      {keyedRows.map(({ row, rowKey }, index) => (
        <div className={styles.wallet} key={rowKey} data-rec={`${list}.${index}`}>
          <Field form={form} label={`${label}: name`} maxLength={40} path={`${list}.${index}.label`} placeholder="Name" size="md" type="text" />
          <Field className="cr-addr" form={form} label={`${label}: ${walletLabel(row.label || "recipient")}`} path={`${list}.${index}.address`} size="md" type="addr"
            note={<CrMessage help={shareNote(form.state, list, row.bps)}><CrErr message={shown(form, `${list}.${index}.bps`)} path={`${list}.${index}.bps`} /></CrMessage>} />
          <Field className="cr-pct" form={form} label={`${label}: ${row.label || "recipient"} share`} path={`${list}.${index}.bps`} size="md" suf="%" type="pct" />
          <IconButton aria-label={`Remove ${row.label || "recipient"}`} className={cx(createSlots.close)} onClick={() => remove(index)}><CloseIcon strokeWidth="2" /></IconButton>
        </div>
      ))}
      <div className={cx("cr-add")}>
        <KitButton disabled={rows.length >= LAUNCH_MAX_RECIPIENTS} icon={<PlusIcon strokeWidth={2.2} />} onClick={append} size="md">{add}</KitButton>
        <CrMessage help={rows.length > 0 ? `${rows.length} of ${LAUNCH_MAX_RECIPIENTS}` : undefined}><CrErr message={error} path={list} /></CrMessage>
      </div>
    </div>
  );
}

function creatorRecipientInput(form: Form) {
  const { draft } = form.state;
  const recipient = launchCreatorFeeRecipient(draft);
  const path = draft.creator_x_handle === undefined ? "creator_fee_recipient" : "creator_x_handle";
  const value = draft.creator_fee_recipient ?? (recipient.kind === "x" ? `@${recipient.handle}` : draft.creator_x_handle ?? "");
  // Availability and the last lookup can go stale. Only the publish endpoint can confirm either.
  const missing = recipient.kind === "x" && recipient.handle === form.state.missingCreatorX;
  return { path, value, recipient, error: missing ? `X account @${recipient.handle} not found.` : shown(form, path) };
}

/** What the chosen recipient means for the creator. Nobody else can claim for the launching wallet: signed in another way, the creator has another one. */
function recipientFacts(kind: ReturnType<typeof launchCreatorFeeRecipient>["kind"], xOpen: boolean): FormFact[] {
  return [
    kind === "publishing_wallet" ? { label: "Claim fees with", value: "This wallet" } : EDITING_RIGHTS,
    ...(xOpen ? [] : [{ label: "X accounts", value: "Unavailable now" }]),
  ];
}

/** Keeps an oversized paste invalid instead of clipping it to a valid destination. */
function editRecipient(value: string): void {
  const input = value.length > LAUNCH_CREATOR_RECIPIENT_MAX ? `${value.slice(0, LAUNCH_CREATOR_RECIPIENT_MAX - 1)}…` : value;
  launchStore.edit((draft) => {
    const edited = { ...draft, creator_fee_recipient: input };
    delete edited.creator_x_handle;
    return edited;
  });
}

/** Who gets the creator's fees: a wallet, or an X account once it claims them. */
export function CreatorRecipientField({ form, xAvailable }: Readonly<{ form: Form; xAvailable: boolean }>) {
  const id = useId();
  const { path, value, recipient, error } = creatorRecipientInput(form);
  const isX = value.trimStart().startsWith("@");
  const previous = useRef<{ wallet: string | undefined; x: string }>({ wallet: "", x: "@" });
  const hint = recipient.kind === "account" ? "Your Blast account" : "Your wallet";
  const wallet = recipient.kind === "publishing_wallet" ? form.state.selfAddress : null;
  const label = isX ? "Creator X handle" : "Creator wallet";

  function changeDestination(raw: string | number): void {
    const input = String(raw);
    if (isX) return editRecipient("@" + input.replace(/^@+/, ""));
    if (input.trimStart().startsWith("@")) {
      if (!xAvailable) return;
      previous.current.wallet = form.state.draft.creator_fee_recipient;
      return editRecipient(input.trimStart());
    }
    editRecipient(input);
  }

  function changeKind(kind: string): void {
    if (isX === (kind === "x")) return;
    if (isX) previous.current.x = value;
    else previous.current.wallet = form.state.draft.creator_fee_recipient;
    const next = kind === "x" ? previous.current.x : previous.current.wallet;
    if (next !== undefined) return editRecipient(next);
    launchStore.edit((draft) => {
      // No destination on a legacy draft means Blast account, not the publishing wallet.
      const restored = { ...draft };
      delete restored.creator_fee_recipient;
      delete restored.creator_x_handle;
      return restored;
    });
  }

  return (
    <>
      <CrSeg label="Creator" value={isX ? "x" : "wallet"}
        options={[["wallet", "Wallet"], ["x", "X account"]]}
        disabled={(mode) => mode === "x" && !xAvailable}
        onChange={changeKind} />
      <CrField error={<CrErr message={error} path={path} />} htmlFor={id} label={label}>
        <CrIn bad={Boolean(error)} describedBy={id + "-facts"} id={id} label={label}
          onLeave={launchStore.touch} onValue={changeDestination}
          path={path} placeholder={isX ? "handle" : wallet ?? hint} pre={isX ? "@" : undefined} size="lg" type="text" value={isX ? value.trimStart().slice(1) : value} />
      </CrField>
      <FactRows id={id + "-facts"} rows={recipientFacts(recipient.kind, xAvailable || form.state.publishing)} />
    </>
  );
}
