"use client";
import { coinNameMatches } from "@blast/core/modules/social/portfolio/core-coins.ts";

import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { LaunchOverview } from "#web/components/blast-ui/blocks/launch/LaunchOverview.tsx";
import { PaymentLine, PaymentLines } from "#web/components/blast-ui/blocks/launch/PaymentLines.tsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type RefObject } from "react";

import { Spinner } from "#web/components/blast-ui/kit/Spinner.tsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Collapse } from "#web/components/blast-ui/Collapse.tsx";
import { CoinPostQuantumMark } from "#web/components/blast-ui/CoinPostQuantumMark.tsx";
import { LaunchPair } from "#web/components/blast-ui/blocks/launch/LaunchPair.tsx";
import { FieldBox, FieldBoxIcon, FieldBoxInput } from "#web/components/blast-ui/kit/Field.tsx";
import { FileField, TextArea } from "#web/components/blast-ui/kit/FormFields.tsx";
import { SearchIcon } from "#web/components/blast-ui/kit/icons.tsx";
import { PasteChip } from "#web/components/blast-ui/kit/PasteChip.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { Switch } from "#web/components/blast-ui/kit/Switch.tsx";
import { launchPostQuantumTermsSchema } from "@blast/core/web/contracts/launch.ts";
import { keepFocusedFieldVisible, revealControl } from "./launch-reveal";
import { Sheet, SheetClose, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { AlertCircleIcon, CheckIcon, PlusIcon } from "#web/components/blast-ui/Icons.tsx";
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
import { legTitle, routedLegText } from "./launch-pay-plan";
import { UploadIcon } from "../create/create-icons";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { cx, createSlots } from "../create/cx";
import { CoinMark, CrErr, CrField } from "../create/fields";
import { QuoteMark } from "../create/QuoteMark";
import { FirstBuyBalance } from "./FirstBuyBalance";
import { LaunchRefundNotice } from "./LaunchRecoveryNotice";
import { useQuoteUsd } from "../prices/use-quote-usd";
import { Field } from "./LaunchForm";
import { edit, shown, type Form } from "./launch-form-model";
import { HIDDEN_SHORTFALL } from "./launch-funding";
import { launchFieldsLocked, launchFirstBuyLocked, visibleIssues, launchStore, launchPublishAction, selectedPostQuantum, switchLaunchQuote, reviewLaunch, type LaunchState } from "./launch-store";
import { launchBlockedReason } from "./launch-review-model";
import { paymentAmounts, paymentNumber, requiredBalance, valuation } from "#web/components/blast-ui/blocks/launch/launch-values.tsx";
import { launchAmount, quoteLabel } from "./launch-format";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import { CreatorFees, AdvancedSection } from "./LaunchSettings";
import { LaunchUnit as Unit } from "#web/components/blast-ui/blocks/launch/LaunchUnit.tsx";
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
    <Sheet
      className={clsx(kitSlots.thickGlass, styles.pairSheet)}
      initialFocus={() => window.matchMedia("(pointer: coarse)").matches ? null : search.current}
      labelledBy={title}
      onRequestClose={onClose}
      open={open}
    >
      <SheetClose onClick={onClose} />
      <SheetHeading id={title} title="Choose a pair" />
      <PairSearch form={form} onClose={onClose} search={search} />
    </Sheet>
  );
}

function PairSearch({ form, onClose, search }: Readonly<{ form: Form; onClose: () => void; search: RefObject<HTMLInputElement | null> }>) {
  const searchId = useId();
  const [query, setQuery] = useState("");
  const quotes = form.rules.quotes;
  const matches = useMemo(() => {
    const needle = query.trim().replace(/^\$/, "").toLowerCase();
    return needle === "" ? quotes : quotes.filter((quote) =>
      coinNameMatches(quote, createQuoteOf(quote)?.name ?? "", needle) || quoteLabel(quote).toLowerCase().includes(needle) || quote.toLowerCase().includes(needle));
  }, [quotes, query]);
  return (
    <div className={styles.picker}>
      <FieldBox element="div" size="md" surface="toolbar">
        <FieldBoxIcon htmlFor={searchId}><SearchIcon /></FieldBoxIcon>
        <FieldBoxInput aria-label="Search coins" autoComplete="off" id={searchId} ref={search} spellCheck={false} type="search" onChange={(event) => setQuery(event.currentTarget.value)} placeholder="Search coins" value={query} />
        <PasteChip size="xs" target={search} value={query} />
      </FieldBox>
      {/* Reserve the unfiltered grid height so typing never moves the search field. */}
      {matches.length < quotes.length && (
        <div className={styles.pickerList} aria-hidden="true">
          {quotes.map(quote => <span className={styles.pairSpace} key={quote} />)}
        </div>
      )}
      <div className={styles.pickerList}>
        {matches.map((quote) => {
          const symbol = quoteLabel(quote);
          const name = createQuoteOf(quote)?.name;
          const selected = quote === form.state.draft.quote_type;
          return (
            <BoardAction
              surface="plain"
              aria-label={name && name !== symbol ? `${symbol} ${name}` : symbol}
              aria-pressed={selected}
              className={styles.coin}
              key={quote}
              onClick={() => {
                switchLaunchQuote(quote, form.rules);
                onClose();
              }}
              title={name}
            >
              <QuoteMark size={34} symbol={symbol} />
              <span className={styles.coinTicker}>{symbol}</span>
              {selected && <span className={styles.pairCheck} aria-hidden="true"><CheckIcon strong /></span>}
            </BoardAction>
          );
        })}
        {matches.length === 0 && (
          <EmptyState className={styles.pickerNone} compact icon={<SearchIcon />} role="status" title="No matching coins"
            action={query.trim() && <KitButton onClick={() => { setQuery(""); search.current?.focus(); }}>Clear search</KitButton>}>
            {query.trim() ? null : "Available pairs will appear here."}
          </EmptyState>
        )}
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
      <LaunchPair symbol={unit} coinType={draft.quote_type} open={picking} onOpen={() => setPicking(true)}
        disabled={locked || !form.rules.quotes.some(quote => quote !== draft.quote_type)} />
      <QuotePicker form={form} onClose={() => setPicking(false)} open={picking && !locked} />
      <CrErr message={shown(form, "quote_type")} path="quote_type" />
    </div>
  );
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
  const usd = useQuoteUsd(draft.quote_type);
  useEffect(() => {
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", keepFocusedFieldVisible);
    return () => viewport?.removeEventListener("resize", keepFocusedFieldVisible);
  }, []);

  // Wallet signing is client-only. Keep uncontrolled edits intact on a blocked Enter.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state.sheetOpen) return;
    if (payment.canReview) {
      reviewLaunch(visibleIssues(state, form.issues));
      return;
    }
    if (payment.eligible || payment.finish) launchPublishAction.get()?.();
  }

  return (
    <form className={clsx(kitSlots.card, styles.card)} noValidate onSubmit={submit}>
      <LaunchOverview
        opening={figures ? valuation(figures.opening, unit, usd) : "—"}
        graduation={figures ? valuation(figures.terminal, unit, usd) : "—"}
        required={requiredBalance(payment, true)}
      />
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
            <BoardAction
              surface="plain"
              aria-label={logoLabel}
              aria-describedby={logoError ? "cr-error-logo" : undefined}
              aria-invalid={Boolean(logoError) || undefined}
              aria-busy={Boolean(state.logoPreview)}
              title={logoLabel}
              data-empty={!logo || undefined}
              className={clsx(cx(createSlots.logo), styles.logo)}
              data-f="logo"
              disabled={state.saveConflict || Boolean(state.logoPreview)}
              onClick={() => file.current?.click()}
            >
              {logo ? <CoinMark draft={draft} logo={logo} size="s112" /> : <span className={styles.uploadLabel}><UploadIcon />Upload logo<span>Required</span></span>}
              {state.logoPreview && <span className={styles.uploading}><Spinner /></span>}
              {logo && !state.logoPreview && <span aria-hidden="true" className={clsx(cx("cr-logo-badge"), styles.upload)}>
                <UploadIcon />
              </span>}
            </BoardAction>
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
          <KitButton aria-controls={descriptionId} aria-expanded={state.descriptionOpen} className={styles.description} size="lg"
            onClick={() => {
              launchStore.set({ descriptionOpen: !state.descriptionOpen });
              if (!state.descriptionOpen) revealControl(descriptionId);
            }} variant="text">
            {draft.description || links.some(link => draft[link.path]) ? <CheckIcon aria-hidden="true" /> : <PlusIcon aria-hidden="true" />}Description &amp; links
          </KitButton>
        </div>
      </div>
      <Collapse id={descriptionId} open={state.descriptionOpen} data-advanced-panel="">
        <fieldset className={styles.metadata} disabled={locked}>
        <CrField label="Description" htmlFor={ids + "-desc"} error={<CrErr message={descriptionError} path="description" />}>
        <TextArea id={ids + "-desc"} aria-label="Description" aria-invalid={Boolean(descriptionError) || undefined}
          aria-describedby={descriptionError ? "cr-error-description" : undefined}
          className={styles.about} data-f="description" disabled={locked}
          maxLength={LAUNCH_DESCRIPTION_MAX} placeholder="What’s your coin about?" rows={3}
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
      <span className={styles.quantumFee} id={id}>{valid ? <>{state.stored?.payment_state === "paid" ? "Paid " : "+"}{paymentNumber(BigInt(offer.fee_mist), 9)} <Unit symbol="SUI" /></> : "Unavailable"}</span>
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
  const paid = state.stored?.payment_state === "paid";
  return (
    <div>
      <PaymentLines aria-label="Launch payment">
        <PaymentLine label={quantum && !paid ? "Launch fee" : "Creation fee"}>{number(costs?.fee)}</PaymentLine>
        <PaymentLine label={atSigning ? "Network gas" : "Gas reserve"}>
          {atSigning ? "At signing" : number(payment.restoring ? null : costs?.gas)}
        </PaymentLine>
        {costs && hasBuy && <PaymentLine label="First buy">{buyAmount(costs.buy)}</PaymentLine>}
        <PaymentLine label="Required balance" total>
          {requiredBalance(payment)}
        </PaymentLine>
        <PaymentLine label="Available balance">
          <AvailableBalance payment={payment} />
        </PaymentLine>
      </PaymentLines>
      <RoutedPayments payment={payment} />
      <UpfrontFeeNote state={state} />
      {!atSigning && <p className={styles.gas}>{payment.routed?.routes.length ? "Unused gas and swap change stay in your wallet." : "Unused gas stays in your wallet."}</p>}
    </div>
  );
}

/** A payment the Blast wallet's own coin cannot cover, paid by a swap from another coin: both amounts, before Launch. */
function RoutedPayments({ payment }: Readonly<{ payment: LaunchPayment }>) {
  if (!payment.routed?.routes.length) return null;
  return (
    <PaymentLines aria-label="Paid with other coins" data-routed="">
      {payment.routed.routes.map((route) => <PaymentLine key={route.leg} label={legTitle(route.leg)}>{routedLegText(route)}</PaymentLine>)}
    </PaymentLines>
  );
}

/** The post-quantum path's fee, paid before publishing and refunded if publishing fails. */
function UpfrontFeeNote({ state }: Readonly<{ state: LaunchState }>) {
  const quantum = selectedPostQuantum(state);
  const stage = state.stored?.payment_state;
  if (!quantum || stage === "legacy" || stage === "refunded" || stage === "refunding") return null;
  return <p className={styles.gas}>{stage === "paid" ? "Publishing paid. Resume without paying again." :
    <>Pay {paymentNumber(BigInt(quantum.fee_mist), 9)} SUI before publishing. If publishing fails, we refund this fee.</>}</p>;
}

function paymentMessage(state: LaunchState, payment: LaunchPayment) {
  const { failed, shortfall, loading, costs } = payment;
  if (state.staleDraft) return "Reload to verify your saved draft.";
  if (payment.restoring) return "Checking launch progress…";
  if (!costs) return "Launch costs unavailable.";
  if (shortfall) return shortfall;
  if (failed?.retry) return diagnosticMessage("Couldn’t check your balance.", { code: failed.code, requestId: failed.requestId });
  if (failed) return state.selfAddress ? "Verify your selected wallet." : "Verify your selected wallet to launch.";
  if (payment.quoting && !payment.failed) return "Getting swap quotes…";
  if (loading && costs.separate) return "Checking balances…";
  if (loading) return "Checking SUI balance…";
  if (state.checkingDraftEdit || state.pendingReset || state.pendingImages || state.reopening) return "Updating draft…";
  return null;
}

function LaunchGuidance({ form, locked, message }: Readonly<{ form: Form; locked: boolean; message: string | null }>) {
  const { state, issues } = form;
  const visible = visibleIssues(state, issues);
  const reason = launchBlockedReason(state, visible);
  if (!reason && visible.length < issues.length) return <SkeletonLine label="Loading starting amounts" status={false} />;
  if (!reason || reason === message) return null;
  if (!visible.length || locked) return <span>{reason}</span>;
  return (
    <KitButton icon={<AlertCircleIcon aria-hidden="true" />} onClick={() => reviewLaunch(visible)} size="lg" variant="text" wrap>
      {reason}
    </KitButton>
  );
}

function launchButtonLabel(state: LaunchState) {
  if (state.stored?.payment_state === "waiting") return "Check payment";
  if (state.publishing) return "Resume launch";
  if (state.missingCreatorX) return "Retry launch";
  return state.draft.symbol ? `Launch $${state.draft.symbol}` : "Launch";
}

function paymentAction(state: LaunchState, payment: LaunchPayment) {
  const locked = state.sheetOpen || state.publishedLaunchId !== null || state.saveConflict || state.staleDraft;
  // A swap quote that could not be read is asked again; every other refusal keeps "Add funds".
  const fund = !locked && payment.shortfall !== null && !payment.routeRetry;
  const requote = !locked && !fund && payment.costs ? payment.routeRetry : null;
  const retry = !locked && !fund && payment.costs ? payment.failed?.retry ?? requote : null;
  const loading = payment.busy || (!fund && !retry && (payment.loading || state.checkingDraftEdit || !!state.pendingReset || !!state.pendingImages));
  const label = fund ? "Add funds" : retry ? (retry === requote ? "Retry quote" : "Retry balance") : launchButtonLabel(state);
  const disabled = locked || (!fund && !retry && !payment.eligible && !payment.canReview);
  return { locked, fund, retry, loading, label, disabled };
}

function LaunchAction({ form, payment }: Readonly<{ form: Form; payment: LaunchPayment }>) {
  const { state } = form;
  const id = useId();
  const stage = state.stored?.payment_state;
  if (stage === "refunding" || stage === "refunded") return (
    <div className={styles.finish}>
      <p className={styles.note} role="status">{stage === "refunded"
        ? "Publishing failed. Fee refunded to your wallet. Start a new draft."
        : "Publishing failed. Your refund is on the way."}</p>
    </div>
  );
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
  const { amountsHidden } = useShellPrefs();
  const { locked, fund, retry, loading, label, disabled } = paymentAction(state, payment);
  const need = fund && amountsHidden ? HIDDEN_SHORTFALL : paymentMessage(state, payment);
  const message = state.publishedLaunchId ? null : need;
  return (
    <div className={styles.finish}>
      <LaunchRefundNotice state={state} />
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
          <KitButton size="lg" variant="text" onClick={() => launchStore.set({ receipt: undefined })}>Check launch progress</KitButton>
        )}
        <LaunchGuidance form={form} locked={locked} message={message} />
        {issues.length === 0 && <span className="sr-only">Launching locks the curve and pool.</span>}
      </div>
    </div>
  );
}

export type { LaunchIssue };
