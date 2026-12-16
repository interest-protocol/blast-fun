import { Checkbox } from "#web/components/blast-ui/Checkbox.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { Button } from "#web/components/blast-ui/Button.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { SelectField } from "#web/components/blast-ui/TextField.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { KitDialogPopup, KitDialogHeader } from "#web/components/blast-ui/kit/KitDialog.tsx";
import { KitSheet, KitSheetTrigger, KitSheetPopup, KitSheetHeader } from "#web/components/blast-ui/kit/KitSheet.tsx";
import { CloseIcon, PlusIcon, WalletIcon } from "#web/components/blast-ui/Icons.tsx";
import { useId, useRef, useState } from "react";

import type { PostKind, ThesisStance } from "@blast/core/modules/launchpad-social/post-contract.ts";
import { SOCIAL_LIMITS } from "@blast/core/modules/launchpad-social/limits.ts";

import type { SignerKind } from "../transaction/action-machine";
import { evidenceLink, KIND_LABELS, STANCE_LABELS, type ComposerDraft, type ComposerResult } from "./theses-model";
import styles from "./Theses.module.css";

/** Anyone's thesis first; the creator kinds hold only for the launch's creator wallet. */
const KINDS: readonly PostKind[] = ["community_thesis", "creator_thesis", "creator_update"];

function codePoints(text: string): number {
  return [...text].length;
}

function PostButton({ signer, label, pending, onPost }: Readonly<{ signer: SignerKind; label: string; pending: SignerKind | null; onPost: (signer: SignerKind) => void }>) {
  return (
    <KitButton variant="primary" size="lg" block
      aria-disabled={pending !== null || undefined}
      onClick={() => {
        if (pending === null) onPost(signer);
      }}
    >
      {label}
    </KitButton>
  );
}

type EditorProps = Readonly<{
  symbol?: string | null;
  onCancel?: () => void;
  /** Render the editor in an existing surface. */
  embedded?: boolean;
  draft: ComposerDraft;
  /** The credentials offered: a Privy session and/or a wallet's Wallet Proof. */
  signer: SignerKind;
  creator: boolean;
  /** The credential a post is waiting on; null when idle. */
  pending: SignerKind | null;
  /** What to fix before anything is sent. */
  problems: readonly string[];
  result: ComposerResult | null;
  onChange: (draft: ComposerDraft) => void;
  onPost: (signer: SignerKind) => void;
  /** Sends the failed post again with its retry key; absent unless the last try failed. */
  onRetry?: () => void;
}>;

export function ComposerForm(props: EditorProps) {
  const [open, setOpen] = useState(false);
  const phone = usePhoneLayout();
  const subject = props.symbol ? "$" + props.symbol : "this coin";
  const { draft, result, pending } = props;
  const started = draft.body || draft.links || draft.disclosureText || draft.stance || draft.discloseWallet;
  if (props.embedded) return <ComposerFields {...props} />;
  const fields = <ComposerFields {...props} onCancel={() => setOpen(false)} />;
  const title = "Thesis on " + subject;
  return <KitSheet open={open} onOpenChange={setOpen}>
    <KitSheetTrigger render={<KitButton size="md" className={styles.write} />}>
      {!started && <PlusIcon />}{started ? "Continue draft" : "Write a thesis"}
    </KitSheetTrigger>
    {!open && <ComposerStatus pending={pending} result={result} />}
    {phone ? <KitSheetPopup className={styles.sheet}>
      <KitSheetHeader title={title} />
      {fields}
    </KitSheetPopup> : <KitDialogPopup wide>
      <KitDialogHeader title={title} />
      {fields}
    </KitDialogPopup>}
  </KitSheet>;
}

const invalid = (link: string) => !!link.trim() && (/\s/.test(link.trim()) || !evidenceLink(link.trim()));

function EvidenceFields({ draft, update }: Readonly<{ draft: ComposerDraft; update: (change: Partial<ComposerDraft>) => void }>) {
  const id = useId();
  const limits = SOCIAL_LIMITS;
  const [slots, setSlots] = useState(() => draft.links ? draft.links.split("\n").map((_, i) => i) : []);
  const focusSlot = useRef<number | null>(null);
  const links = slots.map((_, i) => draft.links.split("\n")[i] ?? "");
  const changeLinks = (rows: string[]) => update({ links: rows.join("\n") });
  return <div className={styles.sources}>
      {slots.map((slot, index) => {
        const link = links[index]!;
        const error = invalid(link);
        return <div key={slot} className={styles.field}>
          <span className={styles.label}>Source {index + 1}{link.trim() && !error ? " · " + evidenceLink(link.trim())?.host : null}</span>
          <div className={styles.linkInput}>
            <input type="url" ref={input => {
              if (input && slot === focusSlot.current) {
                focusSlot.current = null;
                input.focus();
              }
            }} aria-label={"Evidence link " + (index + 1)} placeholder="https://" className={styles.input}
              spellCheck={false} aria-invalid={error} aria-describedby={error ? id + slot : undefined} value={link}
              onChange={event => changeLinks(links.map((url, i) => i === index ? event.target.value : url))} />
            <KitButton variant="text" size="lg" aria-label={"Remove link " + (index + 1)} onClick={() => {
              setSlots(slots.filter(key => key !== slot));
              changeLinks(links.filter((_, i) => index !== i));
            }}><CloseIcon /></KitButton>
          </div>
          {error && <span id={id + slot} className={styles.problem}>Enter one HTTPS link without login details.</span>}
        </div>;
      })}
      {slots.length < limits.evidenceLinks && <KitButton variant="text" size="lg" onClick={() => {
        const next = (slots.at(-1) ?? -1) + 1;
        focusSlot.current = next;
        setSlots([...slots, next]);
      }}>
        <PlusIcon /> Add evidence link <span className={styles.counter}>({slots.length}/{limits.evidenceLinks})</span>
      </KitButton>}
  </div>;
}

function StanceSelector({ draft, update }: Readonly<{ draft: ComposerDraft; update: (change: Partial<ComposerDraft>) => void }>) {
  const stances: (ThesisStance | "none")[] = ["bullish", "neutral", "bearish"];
  if (draft.kind === "creator_update") stances.push("none");
  return <div className={styles.stances} data-unset={!draft.stance && draft.kind !== "creator_update"}>
        <Seg<ThesisStance | "none"> aria-label={draft.kind === "creator_update" ? "Stance (optional for a creator update)" : "Stance"}
          size="lg" items={stances.map(value => ({ value, label: value === "none" ? "None" : STANCE_LABELS[value] }))}
          value={draft.stance ?? "none"} onValueChange={value => update({ stance: value === "none" ? null : value })} />
      </div>;
}

// Attach only on expansion so typing never changes the scroll position or focus.
function revealDisclosure(node: HTMLDivElement | null) {
  node?.scrollIntoView({ block: "nearest" });
}

function EditorFields({ draft, creator, onChange }: Pick<EditorProps, "draft" | "creator" | "onChange">) {
  const id = useId();
  const limits = SOCIAL_LIMITS;
  const [disclosureOpen, setDisclosureOpen] = useState(false);
  const update = (change: Partial<ComposerDraft>) => onChange({ ...draft, ...change });
  return (
    <div className={styles.editor}>
      {creator && <div className={styles.field}>
        <label className={styles.label} htmlFor={`${id}-kind`}>Post type</label>
        <SelectField
          id={`${id}-kind`}
          value={draft.kind}
          onChange={(event) => update({ kind: event.target.value as PostKind })}
        >
          {KINDS.map((kind) => (
            <option key={kind} value={kind}>{KIND_LABELS[kind]}</option>
          ))}
        </SelectField>
      </div>}

      <StanceSelector draft={draft} update={update} />
      <div className={styles.field}>
        <div className={styles.labelRow}>
          <label className={styles.label} htmlFor={`${id}-body`}>Thesis</label>
          <span className={styles.counter} id={`${id}-body-count`}>
            {codePoints(draft.body).toLocaleString("en-US")} / {limits.bodyCodePoints.toLocaleString("en-US")}
          </span>
        </div>
        <textarea
          className={styles.textarea}
          id={`${id}-body`}
          placeholder="What’s your view on this coin?"
          rows={4}
          value={draft.body}
          aria-describedby={`${id}-body-count`}
          onChange={(event) => update({ body: event.target.value })}
        />
      </div>

      <div className={styles.extrasGroup}>
        <EvidenceFields draft={draft} update={update} />
        <div className={styles.extras}>
          <DisclosureButton variant="ghost" aria-expanded={disclosureOpen} aria-controls={id + "-options"}
            onClick={() => setDisclosureOpen(!disclosureOpen)}><WalletIcon /> Disclosure
            <span>{draft.discloseWallet ? "Wallet public" : draft.disclosureText.trim() ? "Note added" : "Optional"}</span>
          </DisclosureButton>
          <div id={id + "-options"} ref={disclosureOpen ? revealDisclosure : undefined} hidden={!disclosureOpen} className={styles.field}>
            <div className={styles.labelRow}>
              <label className={styles.label} htmlFor={`${id}-disclosure`}>Disclosure (optional)</label>
              <span className={styles.counter} id={`${id}-disclosure-count`}>
                {codePoints(draft.disclosureText)} / {limits.disclosureCodePoints}
              </span>
            </div>
            <input
              className={styles.input}
              id={`${id}-disclosure`}
              type="text"
              placeholder="e.g. I work on this project"
              value={draft.disclosureText}
              aria-describedby={`${id}-disclosure-count`}
              onChange={(event) => update({ disclosureText: event.target.value })}
            />
            <label className={styles.choice}>
              <Checkbox checked={draft.discloseWallet} onChange={(event) => update({ discloseWallet: event.target.checked })} />
              Share the wallet I post with and whether it held this coin when Blast checked.
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}

function ComposerFields({ draft, signer, creator, pending, problems, result, onChange, onPost, onRetry, onCancel }: EditorProps) {
  const form = useRef<HTMLFormElement>(null);
  const post = (who: SignerKind) => {
    if (!draft.links.split("\n").some(invalid)) return onPost(who);
    // Focus announces the linked error and brings it back into the scrollable editor.
    const link = form.current?.querySelector<HTMLInputElement>('input[type="url"][aria-invalid="true"]');
    link?.focus({ preventScroll: true });
    link?.scrollIntoView({ block: "center" });
  };
  return (
    <form ref={form} data-modal={onCancel ? "" : undefined} className={styles.composer} aria-label="Post a thesis" onSubmit={(event) => event.preventDefault()}>
      <EditorFields draft={draft} creator={creator} onChange={onChange} />
      {draft.discloseWallet && <p className={styles.note}>Your wallet and holding status will be public.</p>}
      {problems.length > 0 ? (
        <div className={styles.problems} role="alert">
          <ul>
            {problems.map((problem) => <li key={problem}>{problem}</li>)}
          </ul>
        </div>
      ) : null}

      <div className={styles.actions}>
        <KitButton size="lg" onClick={onCancel} variant="text">{pending || result?.tone === "ok" ? "Close" : "Cancel"}</KitButton>
        <PostButton signer={signer} label={draft.kind === "creator_update" ? "Post update" : "Post thesis"} pending={pending} onPost={post} />
        {signer === "wallet" && <span className={styles.hint}>Requires a free wallet signature</span>}
      </div>
      <ComposerStatus pending={pending} result={result} />
      {pending !== null ? (
        <article className={styles.post} aria-label="Your post, posting" data-kind={draft.kind} data-pending="">
          <h3 className={styles.postHeading}>
            <span className={styles.kind}>{KIND_LABELS[draft.kind]}</span>
            {draft.stance ? <span className={styles.stance} data-stance={draft.stance}>{STANCE_LABELS[draft.stance]}</span> : null}
            <span className={styles.author}>Posting…</span>
          </h3>
          <p className={styles.body}>{draft.body}</p>
        </article>
      ) : null}
      {pending === null && onRetry ? <Button onClick={onRetry} size="sm" type="button" variant="ghost">Retry</Button> : null}
    </form>
  );
}

/**
 * Waiting and calm outcomes are a status that stays mounted, so "Waiting…" after a retry is announced; a failed
 * post is an alert beside it with its code on its own line, and takes the status line's place while it shows.
 */
function ComposerStatus({ pending, result }: Readonly<{ pending: SignerKind | null; result: ComposerResult | null }>) {
  const problem = pending === null && result?.tone === "problem" ? result.message : null;
  const waiting = pending === "privy" ? "Waiting for Privy and Blast…" : pending === "wallet" ? "Waiting for the wallet and Blast…" : null;
  return (
    <>
      <p className={problem === null ? styles.status : "sr-only"} role="status" data-tone={pending === null && problem === null ? result?.tone : undefined}>
        {waiting ?? (problem === null ? result?.message : null)}
      </p>
      {problem === null ? null : <p className={styles.status} role="alert" data-tone="problem"><DiagnosticText message={problem} /></p>}
    </>
  );
}
