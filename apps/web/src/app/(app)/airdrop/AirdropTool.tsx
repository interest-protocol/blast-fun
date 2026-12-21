"use client";

import clsx from "clsx";
import { useRef, useState, type ChangeEvent } from "react";

import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
import { AirdropTransactions } from "#web/components/blast-ui/blocks/airdrop/AirdropProgress.tsx";
import { runSummary } from "#web/components/blast-ui/blocks/airdrop/airdrop-status.ts";
import { AirdropSummary } from "#web/components/blast-ui/blocks/airdrop/AirdropSummary.tsx";
import { WalletRows } from "#web/components/blast-ui/blocks/airdrop/WalletRows.tsx";
import styles from "#web/components/blast-ui/blocks/airdrop/Airdrop.module.css";
import { CoinFacts, type BalanceFact } from "#web/components/blast-ui/blocks/vesting/CoinFacts.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { AlertCircleIcon } from "#web/components/blast-ui/Icons.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { FieldGroup, FileField, TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { CoinIdentity } from "#web/components/social/coins/CoinIdentity.tsx";
import { WalletCoinPicker } from "../_tools/WalletCoinPicker.tsx";
import { useSignInGate } from "#web/components/social/SignInGate.tsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { exactAmount } from "#web/lib/vesting/amount-display.ts";

import { AIRDROP_MAX_RECIPIENTS, type AirdropDraftIssue, type AirdropMode } from "#web/lib/airdrop/airdrop-model.ts";
import { amountText, gasText, hasAtoms, progressTexts, shortfallText } from "#web/components/airdrop/airdrop-text.ts";
import { useAirdrop, type AirdropForm } from "#web/components/airdrop/use-airdrop.tsx";
import { useListDrop } from "#web/components/airdrop/use-list-drop.ts";

const MODES = [
  { value: "same", label: "Same amount" },
  { value: "listed", label: "Amount per wallet" },
] as const;

export function AirdropTool({ concurrency }: Readonly<{ concurrency: number }>) {
  const form = useAirdrop(concurrency);
  // Sending, or stopped part-way: the list is the airdrop's and stays as it is. A finished one has cleared it.
  const locked = form.running || (!!form.run && !form.finished);
  const [fixRequest, setFixRequest] = useState(0);
  /** Takes the trader to what Send waits for: the coin, the amount, the first wallet, or the rows to fix. */
  function goTo(target: IssueTarget) {
    if (target === "fix") {
      setFixRequest((count) => count + 1);
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`#${WALLETS_ID} [aria-invalid="true"]`)?.focus());
      return;
    }
    const selector = target === "coin" ? "#airdrop-coin" : target === "amount" ? "#airdrop-amount" : `#${WALLETS_ID} input[aria-label^="Wallet address"]`;
    document.querySelector<HTMLElement>(selector)?.focus();
  }
  return (
    <div className={styles.page}>
      <PageHeader title="Airdrop" />
      <div className={styles.layout}>
        {/* Not a disabled fieldset: a locked list can still be searched, paged and copied from. */}
        <div className={styles.fields}>
          <CoinSection form={form} locked={locked} />
          <RecipientsSection form={form} locked={locked} fixRequest={fixRequest} onFix={() => goTo("fix")} />
        </div>
        <aside className={clsx("card", styles.summary)} aria-label="Airdrop summary">
          <Summary form={form} />
          <div className={styles.action}><Action form={form} goTo={goTo} /></div>
          <Transactions form={form} />
        </aside>
      </div>
      <Dock form={form} goTo={goTo} />
      {form.node}
    </div>
  );
}

const WALLETS_ID = "airdrop-wallets";

function CoinSection({ form, locked }: Readonly<{ form: AirdropForm; locked: boolean }>) {
  const [open, setOpen] = useState(false);
  const hidden = useShellPrefs().amountsHidden;
  const { coin } = form;
  return (
    <section className={clsx("card", styles.section)} aria-labelledby="airdrop-coin-title">
      <div className={styles.heading}>
        <span className={styles.number}>1</span>
        <h2 id="airdrop-coin-title">Coin</h2>
      </div>
      <DisclosureButton
        aria-haspopup="dialog"
        aria-label={coin ? `Change coin, ${coin.symbol}` : "Select coin"}
        className={styles.coinSelect}
        disabled={locked}
        id="airdrop-coin"
        onClick={() => setOpen(true)}
        type="button"
      >
        {coin ? <CoinIdentity showInitial coin={coin} /> : <span>Select coin</span>}
      </DisclosureButton>
      {coin ? <CoinFacts symbol={coin.symbol} decimals={coin.metadataAvailable === false ? null : coin.decimals} coinType={coin.coinType} balance={balanceFact(form, hidden)} /> : null}
      <WalletCoinPicker open={open} onClose={() => setOpen(false)} owner={form.sender} current={coin} hidden={hidden} onChoose={form.chooseCoin} />
    </section>
  );
}

function balanceFact(form: AirdropForm, hidden: boolean): BalanceFact {
  if (form.walletLoading) return { status: "loading" };
  if (!form.viewer.signedIn) return { status: "signed-out" };
  if (form.balance.status === "loading") return { status: "loading" };
  if (form.balance.status === "unavailable") return { status: "unavailable", retry: form.balance.retry ?? null };
  if (hidden) return { status: "hidden" };
  return { status: "ready", exact: exactAmount(form.balance.atoms, form.decimals) };
}

function RecipientsSection({ form, locked, fixRequest, onFix }: Readonly<{ form: AirdropForm; locked: boolean; fixRequest: number; onFix: () => void }>) {
  const unit = form.coin ? (form.coin.metadataAvailable === false ? "atoms" : form.coin.symbol) : "";
  const file = useRef<HTMLInputElement>(null);
  const { parsed, rows } = form;
  const drop = useListDrop(locked, rows.paste, rows.load);
  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (chosen) rows.load(await chosen.text());
  }
  const count = parsed.recipients.length;
  return (
    <section aria-labelledby="airdrop-recipients-title" className={clsx("card", styles.section)} id={WALLETS_ID} {...drop}>
      <div className={styles.heading}>
        <span className={styles.number}>2</span>
        <h2 id="airdrop-recipients-title">Wallets</h2>
      </div>
      <Seg aria-label="Amounts" disabled={locked} items={MODES} value={rows.mode} onValueChange={(mode: AirdropMode) => rows.setMode(mode)} fit />
      {rows.mode === "same" ? (
        <div className={styles.label}>
          <label htmlFor="airdrop-amount">Amount each</label>
          <FieldGroup size="lg" className={styles.amount}>
            <TextField autoComplete="off" id="airdrop-amount" inputMode="decimal" placeholder="0.00" readOnly={locked} value={rows.amount} {...decimalFieldProps(rows.setAmount)} />
            {unit ? <span>{unit}</span> : null}
          </FieldGroup>
        </div>
      ) : null}
      <div className={styles.listFoot}>
        <span className={styles.listCount}>
          {count ? <span><b>{count.toLocaleString("en-US")}</b> {count === 1 ? "wallet" : "wallets"}</span> : <span>Paste a list anywhere, or drop a CSV here.</span>}
          {parsed.issues.length ? (
            <KitButton className={styles.fixChip} icon={<AlertCircleIcon aria-hidden="true" />} onClick={onFix} size="xs" type="button" variant="text">
              {parsed.issues.length.toLocaleString("en-US")} to fix
            </KitButton>
          ) : null}
          {parsed.repeated ? <span>{parsed.repeated.toLocaleString("en-US")} {parsed.repeated === 1 ? "repeat" : "repeats"} merged</span> : null}
        </span>
        <KitButton disabled={locked} size="sm" type="button" variant="line" onClick={() => file.current?.click()}>Upload CSV</KitButton>
        <FileField accept=".csv,.txt,text/csv,text/plain" aria-hidden="true" hidden onChange={(event) => void upload(event)} ref={file} tabIndex={-1} />
      </div>
      <WalletRows
        amounts={rows.mode === "listed"}
        disabled={locked}
        each={rows.mode === "same" ? rows.amount : null}
        fixRequest={fixRequest}
        notes={parsed.notes}
        onAdd={rows.add}
        onChange={rows.change}
        onClear={rows.clear}
        onPaste={rows.paste}
        onRemove={rows.remove}
        onUndo={rows.restore}
        rows={rows.rows}
        undo={rows.undo}
        unit={unit}
      />
    </section>
  );
}

/** The headline while there is no total: the next step, as Create vesting says "Set an amount". */
const NEXT_STEP: Readonly<Partial<Record<AirdropDraftIssue, (form: AirdropForm) => string>>> = {
  coin: () => "Choose a coin",
  amount: () => "Set an amount",
  recipients: () => "Add wallets",
  list: (form) => `Fix ${form.parsed.issues.length.toLocaleString("en-US")} ${form.parsed.issues.length === 1 ? "row" : "rows"}`,
  too_many: () => "Too many wallets",
};

/** The draft's cost, formatted: the total (or the next step), the wallets, the transactions and the gas. */
function draftFigures(form: AirdropForm) {
  const coin = form.coin;
  const ready = !!coin && hasAtoms(form.total);
  const wallets = form.parsed.recipients.length;
  return {
    total: ready ? amountText(form.total, form.decimals, coin.symbol) : null,
    wallets,
    walletsText: wallets ? wallets.toLocaleString("en-US") : null,
    transactions: form.transactions ? form.transactions.toLocaleString("en-US") : null,
    gas: form.estimate.data ? gasText(form.estimate.data.atoms) : form.estimate.isFetching ? <SkeletonLine label="Estimating gas" /> : null,
    shortfall: coin ? shortfallText(form.balanceAtoms, form.total, form.decimals, coin.symbol) : null,
    approvals: form.walletKind === "wallet" && form.transactions > 1 ? form.transactions : null,
  };
}

/** The card's rows: the draft's cost, or a running or finished airdrop in the same places. */
function Summary({ form }: Readonly<{ form: AirdropForm }>) {
  const run = form.run;
  if (run) {
    const status = runSummary(form.batches);
    const coin = form.coin?.coinType === run.coinType ? form.coin : null;
    // The approvals row stays while sending, so the card keeps the draft's rows.
    const approvals = form.walletKind === "wallet" && form.batches.length > 1 ? form.batches.length : null;
    return <AirdropSummary coin={coin} headline={progressTexts(form.batches, run.decimals, run.symbol).total} {...status} approvals={approvals} gas={null} />;
  }
  const figures = draftFigures(form);
  const next = form.issue ? NEXT_STEP[form.issue]?.(form) : null;
  return (
    <AirdropSummary
      coin={form.coin}
      headline={figures.total ?? next ?? "Choose a coin"}
      note={figures.shortfall ?? "Sent straight to every wallet"}
      tone={figures.shortfall ? "warn" : "muted"}
      wallets={figures.walletsText}
      transactions={figures.transactions}
      approvals={figures.approvals}
      gas={figures.gas}
    />
  );
}

/** Every transaction behind one tap at the card's foot; the row keeps its place before sending, so Send never moves. */
function Transactions({ form }: Readonly<{ form: AirdropForm }>) {
  const { explorer } = useDevicePrefs();
  return (
    <div className={styles.foot} data-idle={!form.run || undefined}>
      {form.run ? <AirdropTransactions rows={form.batches} urls={form.batches.map((row) => (row.digest ? explorerTransactionUrl(explorer, row.digest) : null))} /> : null}
    </div>
  );
}

/**
 * Under 900px the summary scrolls away, so Send stays docked at the bottom: alone and full width
 * until there is a total, then beside the total and its wallets and gas. What Send waits for is
 * already marked on the fields, so the dock does not repeat it.
 */
function Dock({ form, goTo }: Readonly<{ form: AirdropForm; goTo: (target: IssueTarget) => void }>) {
  const figures = draftFigures(form);
  const run = form.run;
  const status = run ? runSummary(form.batches) : null;
  const total = run ? progressTexts(form.batches, run.decimals, run.symbol).total : figures.total;
  const wallets = figures.walletsText ? `${figures.walletsText} ${figures.wallets === 1 ? "wallet" : "wallets"}` : null;
  const meta = status ? status.note : figures.gas ? <>{wallets && `${wallets} · `}gas {figures.gas}</> : wallets;
  return (
    <section className={styles.dock} aria-label="Send airdrop" data-bare={total ? undefined : ""}>
      {total ? <p className={styles.dockTotal}>{total}</p> : null}
      {total && meta ? <p className={styles.dockMeta} data-tone={status?.tone}>{meta}</p> : null}
      <Action block={!total} dock form={form} goTo={goTo} />
    </section>
  );
}

type IssueTarget = "coin" | "amount" | "rows" | "fix";

const ISSUE: Readonly<Record<AirdropDraftIssue, Readonly<{ text: (form: AirdropForm) => string; target: IssueTarget | null }>>> = {
  coin: { text: () => "Choose the coin to send", target: "coin" },
  amount: { text: () => "Enter the amount each wallet gets", target: "amount" },
  recipients: { text: () => "Add at least one wallet", target: "rows" },
  list: { text: (form) => `Fix ${form.parsed.issues.length.toLocaleString("en-US")} ${form.parsed.issues.length === 1 ? "row" : "rows"}`, target: "fix" },
  too_many: { text: () => `Up to ${AIRDROP_MAX_RECIPIENTS.toLocaleString("en-US")} wallets per airdrop`, target: null },
  balance: { text: (form) => `Not enough ${form.coin?.symbol ?? ""} for this airdrop`, target: "coin" },
};

/** The line above Send and Send itself; in the dock, the line shows only what no field marks. */
function Action({ form, goTo, dock = false, block = true }: Readonly<{ form: AirdropForm; goTo: (target: IssueTarget) => void; dock?: boolean; block?: boolean }>) {
  const gate = useSignInGate();
  if (form.walletLoading) return <KitButton block={block} disabled size={dock ? "lg" : "xl"} variant="primary"><SkeletonLine label="Restoring your session" /></KitButton>;
  if (!form.viewer.signedIn) return <KitButtonLink block={block} size={dock ? "lg" : "xl"} variant="primary" href={gate.signInHref} onClick={gate.openSignIn} prefetch={false}>Sign in</KitButtonLink>;
  if (form.run && form.finished) return <FinishedAction block={block} dock={dock} goTo={goTo} />;
  return form.run ? <RunAction block={block} dock={dock} form={form} /> : <DraftAction block={block} dock={dock} form={form} goTo={goTo} />;
}

/** Every wallet paid: the list has cleared itself, and Send starts the next one at the wallets. */
function FinishedAction({ dock, block, goTo }: Readonly<{ dock: boolean; block: boolean; goTo: (target: IssueTarget) => void }>) {
  return (
    <>
      {dock ? null : <p className={styles.reason}>Add wallets to send another</p>}
      <KitButton block={block} size={dock ? "lg" : "xl"} variant="primary" onClick={() => goTo("rows")} type="button">Send another</KitButton>
    </>
  );
}

/** A kept airdrop not yet finished: Sending while it runs, Resume once it stops. */
function RunAction({ form, dock, block }: Readonly<{ form: AirdropForm; dock: boolean; block: boolean }>) {
  // The dock keeps only an error; the card keeps its line in every state.
  const note = dock || !form.running ? null : "Keep this tab open until it finishes";
  return (
    <>
      <ReasonLine dock={dock} error={form.error} text={note} />
      <KitButton block={block} size={dock ? "lg" : "xl"} variant="primary" disabled={form.running} onClick={() => void form.start()} type="button">
        <LoadingIndicator label="Sending airdrop" loading={form.running}>{form.running ? "Sending" : "Resume"}</LoadingIndicator>
      </KitButton>
      {!dock && form.canClear ? <KitButton className={styles.secondary} size="sm" variant="text" onClick={form.clear} type="button">Start over</KitButton> : null}
    </>
  );
}

/**
 * Send stays pink as Create vesting's Review does: while something is missing, it takes the
 * trader to that field, and the line above it says what. A limit or a gas problem no field can
 * fix leaves it disabled.
 */
function DraftAction({ form, goTo, dock, block }: Readonly<{ form: AirdropForm; goTo: (target: IssueTarget) => void; dock: boolean; block: boolean }>) {
  const issue = form.issue ? ISSUE[form.issue] : null;
  const blocked = issue ? issue.target === null : form.estimate.isError;
  const reason = issue ? issue.text(form) : form.estimate.isError ? gasProblem(form.estimate.error) : null;
  const reasonId = dock ? "airdrop-dock-reason" : "airdrop-reason";
  // The dock leaves out what a field already shows in amber; a limit or a gas problem no field shows stays.
  const shown = dock && issue?.target ? null : reason;
  const target = issue?.target ?? null;
  return (
    <>
      <ReasonLine
        dock={dock}
        error={form.error}
        id={reasonId}
        onGo={target ? () => goTo(target) : null}
        text={shown ?? (dock ? null : "You pay the network gas")}
        warn={shown !== null}
      />
      <KitButton
        aria-describedby={shown ? reasonId : undefined}
        block={block}
        disabled={blocked}
        size={dock ? "lg" : "xl"}
        variant="primary"
        onClick={() => (target ? goTo(target) : void form.start())}
        type="button"
      >
        Send airdrop
      </KitButton>
    </>
  );
}

/**
 * The one line above Send: an error in red, what Send waits for in amber (a tap goes to the field),
 * or a quiet note. The card keeps the line even when empty, so Send never moves; the dock drops it.
 */
function ReasonLine({ dock, error, text, warn = false, id, onGo = null }: Readonly<{ dock: boolean; error: string | null; text: string | null; warn?: boolean; id?: string; onGo?: (() => void) | null }>) {
  if (error) return <p className={styles.reason} data-tone="down" role={dock ? undefined : "alert"}><AlertCircleIcon aria-hidden="true" />{error}</p>;
  if (!text) return dock ? null : <p className={styles.reason} />;
  if (warn && onGo) return <KitButton className={styles.reason} icon={<AlertCircleIcon aria-hidden="true" />} id={id} onClick={onGo} start type="button" variant="text" wrap>{text}</KitButton>;
  return <p className={styles.reason} id={id}>{warn ? <AlertCircleIcon aria-hidden="true" /> : null}{text}</p>;
}

function gasProblem(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/insufficient|not enough|No valid gas coins/i.test(message)) return "Not enough SUI for network gas";
  return "Network gas could not be estimated. Edit the list or try again shortly";
}
