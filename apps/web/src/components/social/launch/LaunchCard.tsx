"use client";

import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Button, IconButton } from "#web/components/blast-ui/Button.tsx";
import { Collapse } from "#web/components/blast-ui/Collapse.tsx";
import { CoinPostQuantumMark } from "#web/components/blast-ui/CoinPostQuantumMark.tsx";
import { ControlChevron } from "#web/components/blast-ui/ControlChevron.tsx";
import { FieldGroup, FileField, TextArea, TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { Switch } from "#web/components/blast-ui/kit/Switch.tsx";
import { launchPostQuantumTermsSchema } from "@blast/core/web/contracts/launch.ts";
import { groupedExact } from "@blast/core/lib/exact-amount.ts";
import { keepFocusedFieldVisible, revealControl } from "./launch-reveal";
import { Sheet, SheetClose, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { AlertCircleIcon, CheckIcon, PlusIcon, SearchIcon } from "#web/components/blast-ui/Icons.tsx";
import {
  LAUNCH_DESCRIPTION_MAX,
  LAUNCH_HANDLE_MAX,
  LAUNCH_LINK_MAX,
  launchFigures,
  type LaunchIssue,
} from "@blast/core/modules/social/launch/model.ts";
import { bareTelegram, bareXHandle } from "@blast/core/modules/social/sales/validate.ts";

import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { checksSigner, useLaunchPayment, type LaunchPayment } from "./launch-payment";
import { UploadIcon } from "../create/create-icons";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { cx, createSlots } from "../create/cx";
import { CoinMark, CrErr, CrField } from "../create/fields";
import { QuoteMark } from "../create/QuoteMark";
import { FirstBuyBalance } from "./FirstBuyBalance";
import { Field } from "./LaunchForm";
import { edit, shown, type Form } from "./launch-form-model";
import { launchFieldsLocked, launchFirstBuyLocked, visibleIssues, launchStore, launchPublishAction, selectedPostQuantum, switchLaunchQuote, reviewLaunch, type LaunchState } from "./launch-store";
import { launchBlockedReason } from "./launch-review-model";
import { compact, launchAmount, quoteLabel } from "./launch-format";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import { CreatorFees, AdvancedSection } from "./LaunchSettings";
import { Unit } from "./LaunchUnit";
import styles from "./launch-card.module.css";

const links = [
  { path: "tagline", label: "Tagline", maxLength: 80 },
  { path: "site", label: "Website", maxLength: LAUNCH_LINK_MAX },
  { path: "x_handle", label: "X handle", maxLength: LAUNCH_HANDLE_MAX, normalize: bareXHandle },
  { path: "telegram", label: "Telegram", maxLength: LAUNCH_HANDLE_MAX, normalize: bareTelegram },
  { path: "docs_url", label: "Docs URL", maxLength: LAUNCH_LINK_MAX },
  { path: "audit_url", label: "Audit URL", maxLength: LAUNCH_LINK_MAX },
] as const;

/** Every coin the deployment admits, with its symbol, searchable: we support more than fit in a row. */
function QuotePicker({ form, open, onClose }: Readonly<{ form: Form; open: boolean; onClose: () => void }>) {
  const title = useId();
  const search = useRef<HTMLInputElement>(null);
  return (
    <Sheet className={kitSlots.thickGlass} initialFocus={() => search.current} labelledBy={title} onRequestClose={onClose} open={open}>
      <SheetClose onClick={onClose} />
      <SheetHeading id={title} title="Choose a pair" />
      <PairSearch form={form} onClose={onClose} search={search} />
    </Sheet>
  );
}

function PairSearch({ form, onClose, search }: Readonly<{ form: Form; onClose: () => void; search: RefObject<HTMLInputElement | null> }>) {
  const [query, setQuery] = useState("");
  const quotes = form.rules.quotes;
  const matches = useMemo(() => {
    const needle = query.trim().replace(/^\$/, "").toLowerCase();
    return needle === "" ? quotes : quotes.filter((quote) => [quoteLabel(quote), createQuoteOf(quote)?.name, quote].some(term => term?.toLowerCase().includes(needle)));
  }, [quotes, query]);
  return (
    <div className={styles.picker} data-large={quotes.length > 6 || undefined}>
      <FieldGroup className={styles.search} size="md">
        <SearchIcon aria-hidden="true" />
        <TextField aria-label="Search coins" ref={search} type="search" onChange={(event) => setQuery(event.currentTarget.value)} placeholder="Search coins" value={query} />
      </FieldGroup>
      <div className={styles.pickerList}>
        {matches.length === 0 ? (
          <EmptyState className={styles.pickerNone} compact icon={<SearchIcon />} role="status" title="No matching coins"
            action={query.trim() && <Button onClick={() => { setQuery(""); search.current?.focus(); }}>Clear search</Button>}>
            {query.trim() ? null : "Available pairs will appear here."}
          </EmptyState>
        ) : matches.map((quote) => (
            <Button
              aria-pressed={quote === form.state.draft.quote_type}
              className={styles.coin}
              key={quote}
              onClick={() => {
                switchLaunchQuote(quote, form.rules);
                onClose();
              }}
              variant="picker"
            >
              <QuoteMark size={24} symbol={quoteLabel(quote)} />
              <span className={styles.coinTicker}>{quoteLabel(quote)}</span>
              {createQuoteOf(quote)?.name !== quoteLabel(quote) && <span className={styles.hint}>{createQuoteOf(quote)?.name}</span>}
              {quote === form.state.draft.quote_type ? <CheckIcon aria-hidden="true" /> : null}
            </Button>
          ))}
      </div>
    </div>
  );
}

function PairRow({ form }: Readonly<{ form: Form }>) {
  const [picking, setPicking] = useState(false);
  const { draft } = form.state;
  const unit = quoteLabel(draft.quote_type);
  const locked = launchFieldsLocked(form.state);
  return (
    <div className={styles.pair}>
      <span className={styles.pairLabel}>Trading pair</span>
      <Button aria-haspopup="dialog" aria-expanded={picking} aria-label={"Trading pair, " + unit} data-f="quote_type"
        className={styles.pairTrigger} disabled={locked || !form.rules.quotes.some(quote => quote !== draft.quote_type)}
        onClick={() => setPicking(true)} size="lg" variant="picker">
        <QuoteMark size={24} symbol={unit} />{unit}<ControlChevron />
      </Button>
      <QuotePicker form={form} onClose={() => setPicking(false)} open={picking && !locked} />
      <CrErr message={shown(form, "quote_type")} path="quote_type" />
    </div>
  );
}

function Required({ payment, compact = false }: Readonly<{ payment: LaunchPayment; compact?: boolean }>) {
  const { costs } = payment;
  if (payment.finish) return <>Paid</>;
  if (payment.restoring || !costs?.valid) return <>—</>;
  const { number, buyAmount } = paymentAmounts(costs, !compact);
  return <>{number(costs.minimum ? costs.own : costs.required)}{costs.minimum && " + gas"}{costs.separate && <> + {buyAmount(costs.buy)}</>}</>;
}

export function LaunchCard({
  form,
  onLogo,
}: Readonly<{
  form: Form;
  onLogo: (file: File) => void;
}>) {
  const payment = useLaunchPayment(form.state, form.issues);
  const ids = useId();
  const { state, rules } = form;
  const { draft } = state;
  const unit = quoteLabel(draft.quote_type);
  const figures = launchFigures(draft, rules);
  useEffect(() => {
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", keepFocusedFieldVisible);
    return () => viewport?.removeEventListener("resize", keepFocusedFieldVisible);
  }, []);

  // Wallet signing is client-only. Keep uncontrolled edits intact on a blocked Enter.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if ((payment.eligible || payment.finish) && !state.sheetOpen) launchPublishAction.get()?.();
  }

  return (
    <form className={clsx(kitSlots.card, styles.card)} noValidate onSubmit={submit}>
      <dl className={styles.summary} aria-label="Launch overview">
        <div><dt>Opening FDV</dt><dd>{figures ? <>{compact(figures.opening)} <Unit symbol={unit} /></> : "—"}</dd></div>
        <div><dt>Graduation FDV</dt><dd>{figures ? <>{compact(figures.terminal)} <Unit symbol={unit} /></> : "—"}</dd></div>
        <div><dt>Required</dt><dd><Required compact payment={payment} /></dd></div>
      </dl>
      <IdentityRow form={form} ids={ids} key={state.draftId} onLogo={onLogo} />
      <PairRow form={form} key={"pair-" + state.draftId} />
      <div className={styles.options}>
        <FirstBuy form={form} id={ids + "-buy"} key={draft.quote_type} unit={unit} />
        <QuantumRow state={state} />
      </div>
      <div className={styles.disclosures}>
        <CreatorFees form={form} />
        <AdvancedSection form={form} />
      </div>
      <LaunchAction form={form} payment={payment} />
    </form>
  );
}

function FirstBuy({ form, id, unit }: Readonly<{ form: Form; id: string; unit: string }>) {
  const { state, issues } = form;
  const { first_buy: buy, graduation_target: target } = state.draft;
  const progress = buy > 0 && target > 0 && !issues.some(issue => issue.section === "buy" || issue.section === "curve");
  const percent = progress ? buy / target * 100 : 0;
  return (
    <fieldset className={styles.settings} disabled={launchFirstBuyLocked(state) || state.checkingDraftEdit}>
      <div className={styles.buy}>
        <div className={styles.buyLabel}>
          <label htmlFor={id}>First buy <span>Optional</span></label>
          <span id={id + "-balance"}>
            <FirstBuyBalance accountId={state.accountId} address={state.selfAddress} checkSigner={checksSigner(state)} quote={state.draft.quote_type}><Unit symbol={unit} /></FirstBuyBalance>
          </span>
        </div>
        <Field describedBy={`${id}-balance ${id}-progress`} form={form} id={id} label={`Your first buy in ${unit}`} path="first_buy" suf={<Unit symbol={unit} />} type="money" />
        <CrErr message={shown(form, "first_buy")} path="first_buy" />
        <span className={styles.progress} id={id + "-progress"} role="status">
          {progress && <span title={`Raise target: ${launchAmount(target)} ${unit}`}>{percent < 0.1 ? "<0.1" : Number(percent.toFixed(1))}% of target</span>}
        </span>
      </div>
    </fieldset>
  );
}

/**
 * The three things a coin cannot launch without, in reach of each other: the
 * picture that carries it in a feed, its name, and its ticker.
 */
function logoAction(state: LaunchState) {
  if (state.logoPreview) return "Uploading logo";
  return state.logoUrl ? "Replace logo" : "Upload logo (required)";
}

function IdentityRow({ form, ids, onLogo }: Readonly<{ form: Form; ids: string; onLogo: (file: File) => void }>) {
  const { state } = form;
  const { draft } = state;
  const descriptionId = ids + "-description";
  const locked = launchFieldsLocked(state);
  const file = useRef<HTMLInputElement>(null);
  const logo = state.logoPreview ?? state.logoUrl;
  const logoLabel = logoAction(state);
  const logoError = state.logoFailed ? "Upload the logo again." : shown(form, "logo");
  const descriptionError = shown(form, "description");
  return (
    <div>
      <div className={styles.identity}>
        <fieldset className={styles.settings} disabled={locked}>
          <div className={clsx(cx("cr-logo-col"), styles.logoCol)}>
            <IconButton size="touch"
              aria-label={logoLabel}
              aria-describedby={logoError ? "cr-error-logo" : undefined}
              aria-invalid={Boolean(logoError) || undefined}
              aria-busy={Boolean(state.logoPreview)}
              title={logoLabel}
              data-empty={!logo || undefined}
              className={clsx(cx(createSlots.logo), styles.logo)}
              data-f="logo"
              disabled={state.saveConflict}
              onBlur={() => launchStore.touch("logo")}
              onClick={() => file.current?.click()}
              variant="ghost"
            >
              {logo ? <CoinMark draft={draft} logo={logo} size="s112" /> : <span className={styles.uploadLabel}><UploadIcon />Upload logo<span>Required</span></span>}
              {state.logoPreview && <span className={styles.uploading}>Uploading…</span>}
              {logo && !state.logoPreview && <span aria-hidden="true" className={clsx(cx("cr-logo-badge"), styles.upload)}>
                <UploadIcon />
              </span>}
            </IconButton>
            <FileField
              accept="image/png,image/jpeg,image/webp,image/gif"
              disabled={state.saveConflict}
              hidden
              onChange={(event) => {
                const picked = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (picked) onLogo(picked);
              }}
              ref={file}
            />
            <CrErr message={logoError} path="logo" />
          </div>
          <div className={styles.names}>
            <CrField error={<CrErr message={shown(form, "name")} path="name" />} htmlFor={`${ids}-name`} label="Name">
              <Field form={form} id={`${ids}-name`} label="Name" maxLength={64} path="name" placeholder="Coin name" type="text" />
            </CrField>
            <CrField error={<CrErr message={shown(form, "symbol")} path="symbol" />} htmlFor={`${ids}-sym`} label="Ticker">
              <Field form={form} id={`${ids}-sym`} label="Ticker" maxLength={32} path="symbol" placeholder="TICKER" pre="$" type="sym" />
            </CrField>
          </div>
        </fieldset>
        <div className={styles.links}>
          <Button aria-controls={descriptionId} aria-expanded={state.descriptionOpen} className={styles.description}
            onClick={() => {
              launchStore.set({ descriptionOpen: !state.descriptionOpen });
              if (!state.descriptionOpen) revealControl(descriptionId);
            }} variant="ghost">
            {draft.description || links.some(link => draft[link.path]) ? <CheckIcon aria-hidden="true" /> : <PlusIcon aria-hidden="true" />}Description &amp; links
          </Button>
        </div>
      </div>
      <Collapse id={descriptionId} open={state.descriptionOpen} data-advanced-panel="">
        <fieldset className={styles.metadata} disabled={locked}>
        <CrField label="Description" htmlFor={ids + "-desc"} error={<CrErr message={descriptionError} path="description" />}>
        <TextArea id={ids + "-desc"} aria-label="Description" aria-invalid={Boolean(descriptionError) || undefined}
          aria-describedby={descriptionError ? "cr-error-description" : undefined}
          className={styles.about} data-f="description" disabled={locked}
          maxLength={LAUNCH_DESCRIPTION_MAX} placeholder="What’s your coin about?" rows={3}
          onBlur={() => launchStore.touch("description")}
          onChange={(event) => edit({ description: event.currentTarget.value })} value={draft.description} />
        </CrField>
        <div className={styles.fields}>
          {links.map(link => <CrField key={link.path} label={link.label} htmlFor={ids + link.path}
            error={<CrErr message={shown(form, link.path)} path={link.path} />}>
            <Field form={form} id={ids + link.path} label={link.label} maxLength={link.maxLength} path={link.path}
              normalize={"normalize" in link ? link.normalize : undefined} type="text" />
          </CrField>)}
        </div>
        </fieldset>
      </Collapse>
    </div>
  );
}

/**
 * Post-quantum publishing, with what it costs either way: the deployment's
 * creation fee, plus the worker's while it is on. The row only exists when the
 * worker has quoted terms — there is nothing to offer otherwise.
 */
function QuantumRow({ state }: Readonly<{ state: LaunchState }>) {
  const id = useId();
  const quantum = selectedPostQuantum(state);
  const offer = !state.publishing ? state.context.post_quantum : state.stored?.post_quantum;
  if (!offer) return null;
  const valid = launchPostQuantumTermsSchema.safeParse(offer).success;
  return (
    <div className={styles.quantum}>
      <span className={styles.quantumName}>
        <CoinPostQuantumMark decorative />
        <span>Post-quantum<span className="sr-only"> publishing</span></span>
      </span>
      <span className={styles.quantumFee} id={id}>{valid ? <>+{paymentNumber(BigInt(offer.fee_mist), 9)} <Unit symbol="SUI" /></> : "Unavailable"}</span>
      <Switch
        aria-describedby={id}
        aria-label="Post-quantum publishing"
        checked={Boolean(quantum)}
        disabled={state.sheetOpen || state.publishing || (!valid && !quantum)}
        onCheckedChange={(on) => launchStore.set({ selectPostQuantum: on })}
      />
    </div>
  );
}

function paymentNumber(atoms: bigint, scale: number, available = false) {
  const value = groupedExact({ n: atoms, scale }, 2, "floor");
  if (atoms > 0n && value === "0") return "<0.01";
  const remainder = atoms % (10n ** BigInt(Math.max(0, scale - 2)));
  return !available && remainder ? `>${value}` : value;
}

function PaymentRow({ label, children, total }: Readonly<{ label: string; children: ReactNode; total?: boolean }>) {
  return <div className={styles.charge} data-total={total || undefined}><dt>{label}</dt><dd>{children}</dd></div>;
}

function paymentAmounts(costs: LaunchPayment["costs"], showSymbol = true) {
  const number = (atoms: bigint | null | undefined, scale = 9, symbol = "SUI", holding = false) => {
    if (atoms == null) return "—";
    const exact = groupedExact({ n: atoms, scale }, scale);
    return <span title={exact + " " + symbol}>{paymentNumber(atoms, scale, holding)} <Unit showSymbol={showSymbol} symbol={symbol} /></span>;
  };
  const buyAmount = (atoms: bigint | null, holding = false) =>
    number(atoms, costs?.quote.decimals, costs?.quote.symbol, holding);
  return { number, buyAmount, hasBuy: costs && costs.buy > 0n };
}

function AvailableBalance({ payment }: Readonly<{ payment: LaunchPayment }>) {
  const { amountsHidden } = useShellPrefs();
  const { costs, available, other } = payment;
  if (amountsHidden) return <>Hidden</>;
  const { number, buyAmount } = paymentAmounts(costs);
  return <>{number(available, 9, "SUI", true)}{costs?.separate && <> + {buyAmount(other, true)}</>}</>;
}

function PaymentSummary({ state, payment }: Readonly<{ state: LaunchState; payment: LaunchPayment }>) {
  const { costs } = payment;
  const { number, buyAmount, hasBuy } = paymentAmounts(costs);
  const quantum = selectedPostQuantum(state);
  const atSigning = Boolean(quantum || costs?.minimum);
  return (
    <div>
      <dl className={styles.charges} aria-label="Launch payment">
        <PaymentRow label={quantum ? "Launch fee" : "Creation fee"}>{number(costs?.fee)}</PaymentRow>
        <PaymentRow label={atSigning ? "Network gas" : "Gas reserve"}>
          {atSigning ? "At signing" : number(payment.restoring ? null : costs?.gas)}
        </PaymentRow>
        {costs && hasBuy && <PaymentRow label="First buy">{buyAmount(costs.buy)}</PaymentRow>}
        <PaymentRow label="Required balance" total>
          <Required payment={payment} />
        </PaymentRow>
        <PaymentRow label="Available balance">
          <AvailableBalance payment={payment} />
        </PaymentRow>
      </dl>
      {!atSigning && <p className={styles.gas}>Unused gas stays in your wallet.</p>}
    </div>
  );
}

function paymentMessage(state: LaunchState, payment: LaunchPayment) {
  const { failed, shortfall, loading, costs } = payment;
  if (state.staleDraft) return "Reload to verify your saved draft.";
  if (payment.restoring) return "Checking launch progress…";
  if (!costs) return "Launch costs unavailable.";
  if (shortfall) return shortfall;
  if (failed?.retry) return diagnosticMessage("Couldn’t check your balance.", { code: failed.code, requestId: failed.requestId });
  if (failed) return state.selfAddress ? "Verify your selected wallet." : "Verify your selected wallet to launch.";
  if (loading && costs.separate) return "Checking balances…";
  if (loading) return "Checking SUI balance…";
  if (state.checkingDraftEdit || state.pendingReset || state.pendingImages || state.reopening) return "Updating draft…";
  return null;
}

function LaunchGuidance({ form, locked, message }: Readonly<{ form: Form; locked: boolean; message: string | null }>) {
  const { state, issues } = form;
  const visible = visibleIssues(state, issues);
  const reason = launchBlockedReason(state, visible) ?? (visible.length < issues.length ? "Loading starting amounts…" : null);
  if (!reason || reason === message) return null;
  if (!visible.length || locked) return <span>{reason}</span>;
  return (
    <Button className={styles.guidance} variant="ghost" onClick={() => reviewLaunch(visible)}>
      <AlertCircleIcon aria-hidden="true" />
      {reason}
    </Button>
  );
}

function launchButtonLabel(state: LaunchState) {
  if (state.publishing) return "Resume launch";
  if (state.missingCreatorX) return "Retry launch";
  return state.draft.symbol ? `Launch $${state.draft.symbol}` : "Launch";
}

function paymentAction(state: LaunchState, payment: LaunchPayment) {
  const locked = state.sheetOpen || state.publishedLaunchId !== null || state.saveConflict || state.staleDraft;
  const fund = !locked && payment.shortfall !== null;
  const retry = !locked && !fund && payment.costs ? payment.failed?.retry : null;
  const loading = payment.busy || (!fund && !retry && (payment.loading || state.checkingDraftEdit || !!state.pendingReset || !!state.pendingImages));
  const label = fund ? "Add funds" : retry ? "Retry balance" : launchButtonLabel(state);
  const disabled = locked || (!fund && !retry && !payment.eligible);
  return { locked, fund, retry, loading, label, disabled };
}

function LaunchAction({ form, payment }: Readonly<{ form: Form; payment: LaunchPayment }>) {
  const { state } = form;
  const id = useId();
  if (payment.wrongWallet) return (
    <div className={styles.finish}>
      <p className={styles.note} id={id} role="status">Switch to the original launching wallet.</p>
      <KitButton aria-describedby={id} className={styles.launch} data-launch="" disabled size="xl" block variant="primary">Resume launch</KitButton>
    </div>
  );
  if (state.receiptError && state.publishing) return (
    <div className={styles.finish}>
      <p className={styles.note} id={id} role="status"><DiagnosticText message={state.receiptError} /></p>
      <KitButton aria-describedby={id} className={styles.launch} data-launch="" onClick={() => launchStore.set({ receiptError: null })} size="xl" block variant="primary">Retry progress</KitButton>
    </div>
  );
  if (payment.finish) return (
    <div className={styles.finish}>
      <p className={styles.note} id={id}>Your coin is live. Save its cover and links.</p>
      <KitButton aria-describedby={id} className={styles.launch} data-launch="" type="submit" size="xl" block variant="primary">Finish saving</KitButton>
    </div>
  );
  return <PaymentAction form={form} payment={payment} />;
}

function PaymentStatus({ id, message, payment, fund }: Readonly<{
  id: string;
  message: string;
  payment: LaunchPayment;
  fund: boolean;
}>) {
  const hideLoading = payment.loading && !fund && !payment.failed;
  return (
    <div id={id} role="status" className={hideLoading ? "sr-only" : styles.message} data-shortfall={fund || undefined}>
      <DiagnosticText message={message} />
    </div>
  );
}

function PaymentAction({ form, payment }: Readonly<{ form: Form; payment: LaunchPayment }>) {
  const { state, issues } = form;
  const id = useId();
  const run = useShellActions();
  const message = state.publishedLaunchId ? null : paymentMessage(state, payment);
  const { locked, fund, retry, loading, label, disabled } = paymentAction(state, payment);
  return (
    <div className={styles.finish}>
      <PaymentSummary state={state} payment={payment} />
      {message && <PaymentStatus id={id + "-payment"} message={message} payment={payment} fund={fund} />}
      <KitButton
        aria-describedby={message ? `${id}-payment ${id}` : id}
        className={styles.launch}
        data-launch=""
        disabled={disabled}
        loading={loading}
        loadingLabel={payment.busy ? "Launching" : message ?? "Checking draft"}
        type={fund || retry ? "button" : "submit"}
        onClick={fund ? () => run("openDeposit") : retry ?? undefined}
        size="xl"
        block
        variant="primary"
      >
        {label}
      </KitButton>
      <div className={styles.note} id={id} role="status">
        {state.receipt?.unconfirmed && !locked && (
          <Button className={styles.guidance} variant="ghost" onClick={() => launchStore.set({ receipt: undefined })}>Check launch progress</Button>
        )}
        <LaunchGuidance form={form} locked={locked} message={message} />
        {issues.length === 0 && <span className="sr-only">Launching locks the curve and pool.</span>}
      </div>
    </div>
  );
}

export type { LaunchIssue };
