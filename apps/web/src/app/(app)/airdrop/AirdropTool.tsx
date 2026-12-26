"use client";

import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import clsx from "clsx";
import { useRef, useState, type ChangeEvent } from "react";

import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
import { AirdropTransactions } from "#web/components/blast-ui/blocks/airdrop/AirdropProgress.tsx";
import { runSummary } from "#web/components/blast-ui/blocks/airdrop/airdrop-status.ts";
import { AirdropSummary } from "#web/components/blast-ui/blocks/airdrop/AirdropSummary.tsx";
import { WalletRows, type RowsRequest } from "#web/components/blast-ui/blocks/airdrop/WalletRows.tsx";
import styles from "#web/components/blast-ui/blocks/airdrop/Airdrop.module.css";
import { CoinFacts, type BalanceFact } from "#web/components/blast-ui/blocks/vesting/CoinFacts.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { AlertCircleIcon } from "#web/components/blast-ui/Icons.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { SmoothHeight, useStateReveal } from "#web/components/blast-ui/kit/form-motion.tsx";
import { FieldGroup, FileField, TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { landOnField } from "#web/components/blast-ui/kit/land-on-field.ts";
import { MainAction } from "#web/components/blast-ui/kit/MainAction.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { CoinIdentity } from "#web/components/social/coins/CoinIdentity.tsx";
import { HoldersFill, HoldersLeftOut, useHoldersFill, type HoldersFillState } from "./HoldersFill.tsx";
import { WalletCoinPicker } from "../_tools/WalletCoinPicker.tsx";
import { useOpenSignIn } from "#web/components/social/SignInGate.tsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { exactAmount } from "#web/lib/vesting/amount-display.ts";

import type { AirdropMode } from "#web/lib/airdrop/airdrop-model.ts";
import { amountText, gasText, hasAtoms, progressTexts, shortfallText } from "#web/components/airdrop/airdrop-text.ts";
import { runUnit } from "#web/components/airdrop/airdrop-run.ts";
import { sendAction, type GoTo, type HoldersHold, type IssueTarget } from "#web/components/airdrop/send-action.ts";
import { coinUnit, useAirdrop, type AirdropForm } from "#web/components/airdrop/use-airdrop.tsx";
import { useListDrop } from "#web/components/airdrop/use-list-drop.ts";

const MODES = [
  { value: "same", label: "Same amount" },
  { value: "listed", label: "Amount per wallet" },
] as const;

export function AirdropTool({ concurrency }: Readonly<{ concurrency: number }>) {
  const form = useAirdrop(concurrency);
  // Sending, or stopped part-way: the list is the airdrop's and stays as it is.
  const locked = form.running || !!form.listed;
  const holders = useHoldersFill({ sender: form.sender, off: locked || form.walletLoading, rows: form.list.rows, mode: form.list.mode, onFill: form.rows.load, onRemove: form.rows.remove });
  const [request, setRequest] = useState<RowsRequest | null>(null);
  /** Takes the trader to what Send waits for. */
  function goTo(target: IssueTarget) {
    const land = () => landOnField(document.querySelector<HTMLElement>(TARGETS[target]));
    if (target === "fix") setRequest({ view: "fix" });
    if (target === "check") {
      // Safari leaves the focus in the field when a button is pressed, and a row being typed into keeps its caution back.
      document.querySelector<HTMLElement>(`#${WALLETS_ID} :focus`)?.blur();
      form.rows.writeOut();
      setRequest({ view: "check", ids: new Set(form.parsed.unwritten) });
    }
    // The rows to fix or to check, or the next list, have to be drawn first.
    if (target === "fix" || target === "check" || form.finished) requestAnimationFrame(land);
    else land();
  }
  return (
    <div className={styles.page}>
      <PageHeader title="Airdrop" />
      <div className={styles.layout}>
        {/* Not a disabled fieldset: a locked list can still be searched, paged and copied from. */}
        <div className={styles.fields}>
          <CoinSection form={form} locked={locked} />
          <RecipientsSection form={form} holders={holders} locked={locked} request={request} onFix={() => goTo("fix")} />
        </div>
        <aside className={clsx("card", styles.summary)} aria-label="Airdrop summary">
          <Summary form={form} />
          <div className={styles.action}><Action form={form} goTo={goTo} hold={holders.hold} /></div>
          <Transactions form={form} />
        </aside>
      </div>
      <Dock form={form} goTo={goTo} hold={holders.hold} />
      {form.node}
    </div>
  );
}

const WALLETS_ID = "airdrop-wallets";
const TARGETS: Readonly<Record<IssueTarget, string>> = {
  coin: "#airdrop-coin",
  amount: "#airdrop-amount",
  rows: `#${WALLETS_ID} input[aria-label^="Wallet address"]`,
  fix: `#${WALLETS_ID} [aria-invalid="true"]`,
  check: `#${WALLETS_ID} [data-kind]`,
  holders: `#${WALLETS_ID} [aria-label="How many holders"] [role="radio"]`,
};

function CoinSection({ form, locked }: Readonly<{ form: AirdropForm; locked: boolean }>) {
  const [open, setOpen] = useState(false);
  const hidden = useShellPrefs().amountsHidden;
  const { listed } = form;
  // An airdrop's own coin stands with its wallets, whatever the draft held.
  const coin = !listed || listed.coinType === form.coin?.coinType ? form.coin : null;
  const empty = listed?.symbol ?? "Select coin";
  return (
    <section className={clsx("card", styles.section)} aria-labelledby="airdrop-coin-title">
      <div className={styles.heading}>
        <span className={styles.number}>1</span>
        <h2 id="airdrop-coin-title">Coin</h2>
      </div>
      <DisclosureButton
        aria-haspopup="dialog"
        aria-label={coin ? `Change coin, ${coin.symbol}` : empty}
        variant="field"
        size="lg"
        disabled={locked}
        id="airdrop-coin"
        onClick={() => setOpen(true)}
        type="button"
      >
        {coin ? <CoinIdentity coin={coin} /> : <span>{empty}</span>}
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

function RecipientsSection({ form, holders, locked, request, onFix }: Readonly<{ form: AirdropForm; holders: HoldersFillState; locked: boolean; request: RowsRequest | null; onFix: () => void }>) {
  const file = useRef<HTMLInputElement>(null);
  const each = useRef<HTMLDivElement>(null);
  const { coin, list, listed, rows } = form;
  useStateReveal(list.mode, each);
  const { parsed } = list;
  const unit = listed ? runUnit(listed) : coinUnit(coin);
  const drop = useListDrop(locked, rows.paste, holders.loadFile);
  function upload(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (chosen) holders.loadFile(chosen.text());
  }
  const count = parsed.recipients.length;
  return (
    <section aria-labelledby="airdrop-recipients-title" className={clsx("card", styles.section)} id={WALLETS_ID} {...drop}>
      <div className={styles.heading}>
        <span className={styles.number}>2</span>
        <h2 id="airdrop-recipients-title">Wallets</h2>
      </div>
      <SmoothHeight>
        <div className={styles.amounts}>
          <Seg aria-label="Amounts" disabled={locked} items={MODES} value={list.mode} onValueChange={(mode: AirdropMode) => rows.setMode(mode)} fit />
          {list.mode === "same" ? (
            <div className={styles.label} ref={each}>
              <label htmlFor="airdrop-amount">Amount each</label>
              <FieldGroup size="lg" className={styles.amount}>
                <TextField autoComplete="off" id="airdrop-amount" inputMode="decimal" placeholder="0.00" readOnly={locked} value={list.amount} {...decimalFieldProps(rows.setAmount, { locked })} />
                {unit ? <span>{unit}</span> : null}
              </FieldGroup>
            </div>
          ) : null}
        </div>
      </SmoothHeight>
      <HoldersFill state={holders} />
      <div className={styles.listFoot}>
        <span className={styles.listCount}>
          {count ? <span><b>{count.toLocaleString("en-US")}</b> {count === 1 ? "wallet" : "wallets"}</span> : null}
          <HoldersLeftOut state={holders} />
          {parsed.issues.length ? (
            <KitButton className={styles.fixChip} icon={<AlertCircleIcon aria-hidden="true" />} onClick={onFix} size="xs" type="button" variant="text">
              {parsed.issues.length.toLocaleString("en-US")} to fix
            </KitButton>
          ) : null}
          {parsed.notWallets ? <span className={styles.caution}>{parsed.notWallets.toLocaleString("en-US")} not {parsed.notWallets === 1 ? "a wallet" : "wallets"}</span> : null}
          {parsed.repeated ? <span>{parsed.repeated.toLocaleString("en-US")} {parsed.repeated === 1 ? "repeat" : "repeats"} merged</span> : null}
        </span>
        <KitButton disabled={locked} size="sm" type="button" variant="line" onClick={() => file.current?.click()}>Upload CSV</KitButton>
        <FileField accept=".csv,.txt,text/csv,text/plain" aria-hidden="true" hidden onChange={upload} ref={file} tabIndex={-1} />
      </div>
      <WalletRows
        amounts={list.mode === "listed"}
        disabled={locked}
        each={list.mode === "same" ? list.amount : null}
        request={request}
        notes={parsed.notes}
        onAdd={rows.add}
        onChange={rows.change}
        onClear={rows.clear}
        onPaste={rows.paste}
        onRemove={rows.remove}
        onUndo={rows.restore}
        rows={list.rows}
        undo={list.undo}
        unit={unit}
      />
    </section>
  );
}

/** The draft's cost, formatted: the total, the wallets, the transactions and the gas. */
function draftFigures(form: AirdropForm, hidden: boolean) {
  const coin = form.coin;
  const ready = !!coin && hasAtoms(form.total);
  const wallets = form.parsed.recipients.length;
  return {
    total: ready ? amountText(form.total, form.decimals, coinUnit(coin)) : null,
    wallets,
    walletsText: wallets ? wallets.toLocaleString("en-US") : null,
    transactions: form.transactions ? form.transactions.toLocaleString("en-US") : null,
    gas: form.estimate.data ? gasText(form.estimate.data.atoms) : form.estimate.isFetching ? <SkeletonLine label="Estimating gas" /> : null,
    shortfall: coin ? shortfallText(form.balanceAtoms, form.total, form.decimals, coinUnit(coin), hidden) : null,
    approvals: form.walletKind === "wallet" && form.transactions > 1 ? form.transactions : null,
  };
}

/** The card's rows: the draft's cost, or a running or finished airdrop in the same places. */
function Summary({ form }: Readonly<{ form: AirdropForm }>) {
  const hidden = useShellPrefs().amountsHidden;
  const run = form.run;
  if (run) {
    const status = runSummary(form.batches);
    const coin = form.coin?.coinType === run.coinType ? form.coin : null;
    // The approvals row stays while sending, so the card keeps the draft's rows.
    const approvals = form.walletKind === "wallet" && form.batches.length > 1 ? form.batches.length : null;
    return <AirdropSummary coin={coin} headline={progressTexts(form.batches, run.decimals, runUnit(run)).total} {...status} approvals={approvals} gas={null} />;
  }
  const figures = draftFigures(form, hidden);
  return (
    <AirdropSummary
      coin={form.coin}
      headline={figures.total ?? "Nothing to send yet"}
      note={figures.shortfall}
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
 * until there is a total, then beside the total and its wallets and gas.
 */
function Dock({ form, goTo, hold }: Readonly<{ form: AirdropForm; goTo: GoTo; hold: HoldersHold }>) {
  const figures = draftFigures(form, useShellPrefs().amountsHidden);
  const run = form.run;
  const status = run ? runSummary(form.batches) : null;
  const total = run ? progressTexts(form.batches, run.decimals, runUnit(run)).total : figures.total;
  const wallets = figures.walletsText ? `${figures.walletsText} ${figures.wallets === 1 ? "wallet" : "wallets"}` : null;
  const meta = status ? status.note : figures.gas ? <>{wallets && `${wallets} · `}gas {figures.gas}</> : wallets;
  return (
    <section className={styles.dock} aria-label="Send airdrop" data-bare={total ? undefined : ""}>
      {total ? <p className={styles.dockTotal}>{total}</p> : null}
      {total && meta ? <p className={styles.dockMeta} data-tone={status?.tone}>{meta}</p> : null}
      <Action dock form={form} goTo={goTo} hold={hold} />
    </section>
  );
}

/** Send, with one line above it: an error in red, or what must not be missed. The card keeps the line even when empty, so Send never moves; the dock shows only an error. */
function Action({ form, goTo, hold, dock = false }: Readonly<{ form: AirdropForm; goTo: GoTo; hold: HoldersHold; dock?: boolean }>) {
  const { action, note } = sendAction(form, goTo, useOpenSignIn(), hold);
  return (
    <>
      {form.error ? <p className={styles.reason} data-tone="down" role="alert"><AlertCircleIcon aria-hidden="true" /><DiagnosticText message={form.error} /></p> : null}
      {dock || form.error ? null : <p className={styles.reason} data-tone={form.running ? "warn" : undefined}>{form.running ? <AlertCircleIcon aria-hidden="true" /> : null}{note}</p>}
      <MainAction {...action} />
      {form.unfinished && form.canClear ? <KitButton className={styles.secondary} size="sm" variant="text" onClick={() => void form.clear()} type="button">Start over</KitButton> : null}
    </>
  );
}
