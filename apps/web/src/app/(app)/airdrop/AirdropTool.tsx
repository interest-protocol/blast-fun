"use client";

import clsx from "clsx";
import { useRef, useState, type ChangeEvent } from "react";

import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
import { AirdropProgress } from "#web/components/blast-ui/blocks/airdrop/AirdropProgress.tsx";
import { AirdropSummary } from "#web/components/blast-ui/blocks/airdrop/AirdropSummary.tsx";
import { WalletRows } from "#web/components/blast-ui/blocks/airdrop/WalletRows.tsx";
import styles from "#web/components/blast-ui/blocks/airdrop/Airdrop.module.css";
import { CoinFacts, type BalanceFact } from "#web/components/blast-ui/blocks/vesting/CoinFacts.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { AlertCircleIcon } from "#web/components/blast-ui/Icons.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { FieldGroup, FileField, TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { CoinIdentity } from "#web/components/social/coins/CoinIdentity.tsx";
import { WalletCoinPicker } from "../_tools/WalletCoinPicker.tsx";
import { SignInLink } from "#web/components/social/SignInGate.tsx";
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
  const locked = form.running || !!form.run;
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
        <fieldset className={styles.fields} disabled={locked}>
          <CoinSection form={form} />
          <RecipientsSection form={form} fixRequest={fixRequest} onFix={() => goTo("fix")} />
        </fieldset>
        <aside className={clsx("card", styles.summary)} aria-label="Airdrop summary">
          {form.run ? <RunProgress form={form} /> : <DraftSummary form={form} />}
          <div className={styles.action}><Action form={form} goTo={goTo} /></div>
        </aside>
      </div>
      <Dock form={form} goTo={goTo} />
      {form.node}
    </div>
  );
}

const WALLETS_ID = "airdrop-wallets";

function CoinSection({ form }: Readonly<{ form: AirdropForm }>) {
  const [open, setOpen] = useState(false);
  const hidden = useShellPrefs().amountsHidden;
  const { coin } = form;
  return (
    <section className={styles.section} aria-labelledby="airdrop-coin-title">
      <div className={styles.heading}>
        <span className={styles.number}>1</span>
        <h2 id="airdrop-coin-title">Coin</h2>
      </div>
      <DisclosureButton
        aria-haspopup="dialog"
        aria-label={coin ? `Change coin, ${coin.symbol}` : "Select coin"}
        className={styles.coinSelect}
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

function RecipientsSection({ form, fixRequest, onFix }: Readonly<{ form: AirdropForm; fixRequest: number; onFix: () => void }>) {
  const unit = form.coin ? (form.coin.metadataAvailable === false ? "atoms" : form.coin.symbol) : "";
  const file = useRef<HTMLInputElement>(null);
  const { parsed, rows } = form;
  const drop = useListDrop(form.running || !!form.run, rows.paste, rows.load);
  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (chosen) rows.load(await chosen.text());
  }
  const count = parsed.recipients.length;
  return (
    <section aria-labelledby="airdrop-recipients-title" className={styles.section} id={WALLETS_ID} {...drop}>
      <div className={styles.heading}>
        <span className={styles.number}>2</span>
        <h2 id="airdrop-recipients-title">Wallets</h2>
      </div>
      <Seg aria-label="Amounts" items={MODES} value={rows.mode} onValueChange={(mode: AirdropMode) => rows.setMode(mode)} fit />
      {rows.mode === "same" ? (
        <div className={styles.label}>
          <label htmlFor="airdrop-amount">Amount each</label>
          <FieldGroup size="lg" className={styles.amount}>
            <TextField autoComplete="off" id="airdrop-amount" inputMode="decimal" placeholder="0.00" value={rows.amount} {...decimalFieldProps(rows.setAmount)} />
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
        <KitButton size="sm" type="button" variant="line" onClick={() => file.current?.click()}>Upload CSV</KitButton>
        <FileField accept=".csv,.txt,text/csv,text/plain" aria-hidden="true" hidden onChange={(event) => void upload(event)} ref={file} tabIndex={-1} />
      </div>
      <WalletRows
        amounts={rows.mode === "listed"}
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

/** The draft's cost, formatted: total, wallets, gas; transactions and approvals behind Details. */
function draftFigures(form: AirdropForm) {
  const coin = form.coin;
  const ready = !!coin && hasAtoms(form.total);
  return {
    total: ready ? amountText(form.total, form.decimals, coin.symbol) : null,
    wallets: form.parsed.recipients.length,
    gas: form.estimate.data ? gasText(form.estimate.data.atoms) : form.estimate.isFetching ? "Estimating" : null,
    shortfall: coin ? shortfallText(form.balanceAtoms, form.total, form.decimals, coin.symbol) : null,
    transactions: form.transactions,
    approvals: form.walletKind === "wallet" && form.transactions > 1 ? form.transactions : null,
  };
}

function DraftSummary({ form }: Readonly<{ form: AirdropForm }>) {
  return <AirdropSummary {...draftFigures(form)} />;
}

function RunProgress({ form }: Readonly<{ form: AirdropForm }>) {
  const { explorer } = useDevicePrefs();
  const run = form.run!;
  return <AirdropProgress {...progressTexts(form.batches, run.decimals, run.symbol)} rows={form.batches} explorerUrl={(digest) => explorerTransactionUrl(explorer, digest)} />;
}

/**
 * Under 900px the summary scrolls away, so Send stays docked at the bottom: alone and full width
 * until there is a total, then beside the total, the wallets and the gas. What Send waits for is
 * already marked on the fields, so the dock does not repeat it.
 */
function Dock({ form, goTo }: Readonly<{ form: AirdropForm; goTo: (target: IssueTarget) => void }>) {
  const figures = draftFigures(form);
  const run = form.run;
  const paid = form.batches.reduce((sum, batch) => sum + (batch.phase === "sent" ? batch.recipients : 0), 0);
  const wallets = form.batches.reduce((sum, batch) => sum + batch.recipients, 0);
  const total = run ? progressTexts(form.batches, run.decimals, run.symbol).sent : figures.total;
  const meta = run
    ? `${paid.toLocaleString("en-US")} of ${wallets.toLocaleString("en-US")} wallets paid`
    : [figures.wallets ? `${figures.wallets.toLocaleString("en-US")} ${figures.wallets === 1 ? "wallet" : "wallets"}` : null, figures.gas ? `gas ${figures.gas}` : null].filter(Boolean).join(" · ");
  return (
    <section className={styles.dock} aria-label="Send airdrop" data-bare={total ? undefined : ""}>
      {total ? <p className={styles.dockTotal}>{total}</p> : null}
      {total && meta ? <p className={styles.dockMeta}>{meta}</p> : null}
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

/** Send and what it waits for; in the dock, the secondary Start over stays in the card above. */
function Action({ form, goTo, dock = false, block = true }: Readonly<{ form: AirdropForm; goTo: (target: IssueTarget) => void; dock?: boolean; block?: boolean }>) {
  if (form.walletLoading) return <KitButton block={block} disabled size="lg" variant="primary"><SkeletonLine label="Restoring your session" /></KitButton>;
  if (!form.viewer.signedIn) return <SignInLink variant="primary" />;
  return form.run ? <RunAction block={block} dock={dock} form={form} /> : <DraftAction block={block} dock={dock} form={form} goTo={goTo} />;
}

/** A kept airdrop: Resume until every batch is on chain, then New airdrop. */
function RunAction({ form, dock, block }: Readonly<{ form: AirdropForm; dock: boolean; block: boolean }>) {
  const finished = form.run!.batches.every((record) => record.outcome === "success");
  return (
    <>
      {form.error ? <p className={styles.error} role={dock ? undefined : "alert"}>{form.error}</p> : null}
      {finished ? (
        <KitButton block={block} size="lg" variant="primary" onClick={form.clear} type="button">New airdrop</KitButton>
      ) : (
        <KitButton block={block} size="lg" variant="primary" disabled={form.running} onClick={() => void form.start()} type="button">
          <LoadingIndicator label="Sending airdrop" loading={form.running}>{form.running ? "Sending" : "Resume"}</LoadingIndicator>
        </KitButton>
      )}
      {!dock && !finished && form.canClear ? <KitButton className={styles.secondary} size="sm" variant="text" onClick={form.clear} type="button">Start over</KitButton> : null}
    </>
  );
}

function DraftAction({ form, goTo, dock, block }: Readonly<{ form: AirdropForm; goTo: (target: IssueTarget) => void; dock: boolean; block: boolean }>) {
  const issue = form.issue ? ISSUE[form.issue] : null;
  const reason = issue ? issue.text(form) : form.estimate.isError ? gasProblem(form.estimate.error) : null;
  // The dock leaves out what a field already shows in amber; a limit or a gas problem no field shows stays.
  const shown = dock && issue?.target ? null : reason;
  const reasonId = dock ? "airdrop-dock-reason" : "airdrop-reason";
  return (
    <>
      {form.error ? <p className={styles.error} role={dock ? undefined : "alert"}>{form.error}</p> : null}
      <KitButton aria-describedby={shown ? reasonId : undefined} block={block} disabled={reason !== null} size="lg" variant="primary" onClick={() => void form.start()} type="button">
        Send airdrop
      </KitButton>
      {shown && issue?.target ? (
        <KitButton className={styles.reason} icon={<AlertCircleIcon aria-hidden="true" />} id={reasonId} onClick={() => goTo(issue.target!)} start type="button" variant="text" wrap>{shown}</KitButton>
      ) : shown ? (
        <p className={styles.reason} id={reasonId}><AlertCircleIcon aria-hidden="true" />{shown}</p>
      ) : null}
    </>
  );
}

function gasProblem(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/insufficient|not enough|No valid gas coins/i.test(message)) return "Not enough SUI for network gas";
  return "Network gas could not be estimated. Edit the list or try again shortly";
}
