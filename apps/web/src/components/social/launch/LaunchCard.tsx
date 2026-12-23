"use client";
import { coinNameMatches } from "@blast/core/modules/social/portfolio/core-coins.ts";

import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { LaunchOverview } from "#web/components/blast-ui/blocks/launch/LaunchOverview.tsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { useEffect, useId, useMemo, useRef, useState, type RefObject, type SyntheticEvent } from "react";

import { Spinner } from "#web/components/blast-ui/kit/Spinner.tsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import type { ActionBlock, MainActionProps } from "#web/components/blast-ui/kit/MainAction.tsx";
import { FormSetting, TransactionForm, type TransactionFormProps } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { CoinPostQuantumMark } from "#web/components/blast-ui/CoinPostQuantumMark.tsx";
import { LaunchPair } from "#web/components/blast-ui/blocks/launch/LaunchPair.tsx";
import { FieldBox, FieldBoxIcon, FieldBoxInput } from "#web/components/blast-ui/kit/Field.tsx";
import { FileField, TextArea } from "#web/components/blast-ui/kit/FormFields.tsx";
import { SearchIcon } from "#web/components/blast-ui/kit/icons.tsx";
import { PasteChip } from "#web/components/blast-ui/kit/PasteChip.tsx";
import { Switch } from "#web/components/blast-ui/kit/Switch.tsx";
import { launchPostQuantumTermsSchema } from "@blast/core/web/contracts/launch.ts";
import { keepFocusedFieldVisible } from "./launch-reveal";
import { Sheet, SheetClose, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { CheckIcon } from "#web/components/blast-ui/Icons.tsx";
import {
  LAUNCH_DESCRIPTION_MAX,
  LAUNCH_HANDLE_MAX,
  LAUNCH_LINK_MAX,
  launchFigures,
  type LaunchIssue,
} from "@blast/core/modules/social/launch/model.ts";
import { bareTelegram, bareXHandle } from "@blast/core/modules/social/sales/validate.ts";

import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { checksSigner, useLaunchPayment, type LaunchPayment } from "./launch-payment";
import { launchFacts } from "./launch-facts.tsx";
import { UploadIcon } from "../create/create-icons";
import { cx, createSlots } from "../create/cx";
import { CoinMark, CrErr, CrField } from "../create/fields";
import { QuoteMark } from "../create/QuoteMark";
import { FirstBuyBalance } from "./FirstBuyBalance";
import { useQuoteUsd } from "../prices/use-quote-usd";
import { Field } from "./LaunchForm";
import { edit, shown, type Form } from "./launch-form-model";
import { launchFieldsLocked, launchFirstBuyLocked, launchStore, launchPublishAction, selectedPostQuantum, showLaunchNotices, switchLaunchQuote, type LaunchState } from "./launch-store";
import { launchBlocks, launchWait, paymentDetail } from "./launch-action";
import { paymentNumber, requiredBalance, valuation } from "#web/components/blast-ui/blocks/launch/launch-values.tsx";
import { launchAmount, quoteLabel } from "./launch-format";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import { AdvancedSection, CreatorFees, LaunchSection } from "./LaunchSettings";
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
  const end = useLaunchEnd(form, payment);
  useEffect(() => {
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", keepFocusedFieldVisible);
    return () => viewport?.removeEventListener("resize", keepFocusedFieldVisible);
  }, []);

  /** Enter in a field launches nothing: only the button does. */
  function stay(event: SyntheticEvent): void {
    event.preventDefault();
  }

  function launch() {
    if (!state.sheetOpen && (payment.eligible || payment.finish)) launchPublishAction.get()?.();
  }

  return (
    <form className={clsx(kitSlots.card, styles.card)} noValidate onSubmit={stay}>
      <LaunchOverview
        opening={figures ? valuation(figures.opening, unit, usd) : "—"}
        graduation={figures ? valuation(figures.terminal, unit, usd) : "—"}
        required={requiredBalance(payment, true)}
      />
      <TransactionForm aria-label="Coin launch" {...end} action={{ onPress: launch, ...end.action, "data-launch": "" }}
        inputs={<>
          <IdentityRow form={form} ids={ids} key={state.draftId} onLogo={onLogo} />
          <PairRow form={form} key={"pair-" + state.draftId} />
          <FirstBuy form={form} id={ids + "-buy"} key={draft.quote_type} unit={unit} />
        </>}
        settings={<>
          <DescriptionSection form={form} key={state.draftId} />
          <QuantumRow state={state} />
          <CreatorFees form={form} />
          <AdvancedSection form={form} />
        </>} />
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
  const locked = launchFieldsLocked(state);
  const file = useRef<HTMLInputElement>(null);
  const logo = state.logoPreview ?? state.logoUrl;
  const logoLabel = logoAction(state);
  const logoError = state.logoFailed ? "Upload the logo again." : shown(form, "logo");
  return (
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
    </div>
  );
}

/** What the coin's page says about it: optional, so it opens on a press. */
function DescriptionSection({ form }: Readonly<{ form: Form }>) {
  const ids = useId();
  const { state } = form;
  const { draft } = state;
  const descriptionError = shown(form, "description");
  const wrong = descriptionError || links.some((link) => shown(form, link.path));
  const written = draft.description || links.some((link) => draft[link.path]);
  return (
    <LaunchSection locked={launchFieldsLocked(state)} name="Description & links" open={state.descriptionOpen} value={written ? "Added" : "Optional"}
      warning={wrong ? "Check details" : undefined} onToggle={() => launchStore.set({ descriptionOpen: !state.descriptionOpen })}>
      <CrField label="Description" htmlFor={ids + "-desc"} error={<CrErr message={descriptionError} path="description" />}>
        <TextArea id={ids + "-desc"} aria-label="Description" aria-invalid={Boolean(descriptionError) || undefined}
          aria-describedby={descriptionError ? "cr-error-description" : undefined}
          className={styles.about} data-f="description"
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
    </LaunchSection>
  );
}

/**
 * Post-quantum publishing and its price, which replaces the launch price while
 * it is on. The row only exists when the worker has quoted terms — there is
 * nothing to offer otherwise.
 */
function QuantumRow({ state }: Readonly<{ state: LaunchState }>) {
  const id = useId();
  const quantum = selectedPostQuantum(state);
  const offer = !state.publishing ? state.context.post_quantum : state.stored?.post_quantum;
  if (!offer) return null;
  const valid = launchPostQuantumTermsSchema.safeParse(offer).success;
  return (
    <FormSetting label={<span className={styles.quantumName}><CoinPostQuantumMark decorative />Post-quantum<span className="sr-only"> publishing</span></span>}>
      <span className={styles.quantumFee} id={id}>{valid ? <>{state.stored?.payment_state === "paid" ? "Paid " : ""}{paymentNumber(BigInt(offer.fee_mist), 9)} <Unit symbol="SUI" /></> : "Unavailable"}</span>
      <Switch
        aria-describedby={id}
        aria-label="Post-quantum publishing"
        checked={Boolean(quantum)}
        disabled={state.sheetOpen || state.publishing || (!valid && !quantum)}
        onCheckedChange={(on) => launchStore.set({ selectPostQuantum: on })}
      />
    </FormSetting>
  );
}

function launchVerb(state: LaunchState): string {
  if (state.stored?.payment_state === "waiting") return "Check payment";
  if (state.publishing) return "Resume launch";
  if (state.missingCreatorX) return "Retry launch";
  return state.draft.symbol ? `Launch $${state.draft.symbol}` : "Launch";
}

type LaunchEnd = Pick<TransactionFormProps, "facts" | "error"> & Readonly<{ action: Omit<MainActionProps, "onPress"> & Partial<Pick<MainActionProps, "onPress">> }>;

/** A launch past its payment: refunded, live, or waiting for the wallet that began it. Null while it can still be paid. */
function settledLaunch(state: LaunchState, payment: LaunchPayment): LaunchEnd | null {
  const stage = state.stored?.payment_state;
  if (stage === "refunding" || stage === "refunded") {
    const back = stage === "refunded";
    return {
      facts: [{ label: "Publishing", value: "Failed", tone: "down" }, { label: "Publishing fee", value: back ? "Refunded" : "Refund on its way" }],
      action: { verb: "Launch", block: back ? { reason: "Start a new draft to launch", goTo: showLaunchNotices } : { reason: "Refund on its way" } },
    };
  }
  if (payment.wrongWallet) return { facts: [], action: { verb: "Resume launch", block: { reason: "Switch to the original launching wallet", tone: "wrong" } } };
  if (state.receiptError && state.publishing) return { facts: [], error: state.receiptError, action: { verb: "Retry progress", onPress: () => launchStore.set({ receiptError: null }) } };
  if (payment.finish) return { facts: [{ label: "Your coin", value: "Live" }, { label: "Left to save", value: "Cover and links" }], action: { verb: "Finish saving" } };
  return null;
}

/** What a launch costs, whether it can go, and why not. */
function useLaunchEnd({ state, issues }: Form, payment: LaunchPayment): LaunchEnd {
  const run = useShellActions();
  const { amountsHidden } = useShellPrefs();
  const settled = settledLaunch(state, payment);
  if (settled) return settled;
  const { block, next } = launchBlocks(state, payment, issues, { deposit: () => run("openDeposit"), amountsHidden });
  const ready = payment.eligible && !state.sheetOpen;
  return {
    facts: [
      ...launchFacts(state, payment, amountsHidden),
      ...(issues.length === 0 ? [{ label: "After launch", value: "Curve and pool locked" }] : []),
      ...(state.receipt?.unconfirmed && !state.sheetOpen ? [{ label: "Last press", value: <KitButton size="sm" variant="text" onClick={() => launchStore.set({ receipt: undefined })}>Check launch progress</KitButton> }] : []),
      ...(next ? [{ label: "Then", value: <NextBlock block={next} />, tone: "warn" as const }] : []),
    ],
    error: paymentDetail(payment, amountsHidden),
    action: { verb: launchVerb(state), block, waiting: !ready && launchWait(state, payment, issues), working: payment.busy ? "Launching…" : null },
  };
}

/** The second thing a launch still needs, once the button's own is done. */
function NextBlock({ block: { reason, goTo } }: Readonly<{ block: ActionBlock }>) {
  return goTo ? <KitButton onClick={goTo} size="sm" variant="text" wrap>{reason}</KitButton> : <>{reason}</>;
}

export type { LaunchIssue };
