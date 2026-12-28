"use client";
import { coinNameMatches } from "@blast/core/modules/social/coins/coin-catalog.ts";

import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { useEffect, useId, useMemo, useRef, useState, type RefObject, type SyntheticEvent } from "react";

import { Spinner } from "#web/components/blast-ui/kit/Spinner.tsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { FormSetting, TransactionForm } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { CoinPostQuantumMark } from "#web/components/blast-ui/CoinPostQuantumMark.tsx";
import { LaunchPair } from "#web/components/blast-ui/blocks/launch/LaunchPair.tsx";
import { FieldBox, FieldBoxIcon, FieldBoxInput } from "#web/components/blast-ui/kit/Field.tsx";
import { FileField, TextArea } from "#web/components/blast-ui/kit/FormFields.tsx";
import { PasteChip } from "#web/components/blast-ui/kit/PasteChip.tsx";
import { Switch } from "#web/components/blast-ui/kit/Switch.tsx";
import { launchPostQuantumTermsSchema } from "@blast/core/web/contracts/launch.ts";
import { keepFocusedFieldVisible } from "./launch-reveal";
import { Sheet, SheetClose, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { CheckIcon, PlusIcon, SearchIcon, UploadIcon } from "#web/components/blast-ui/Icons.tsx";
import {
  LAUNCH_DESCRIPTION_MAX,
  LAUNCH_HANDLE_MAX,
  LAUNCH_LINK_MAX,
} from "@blast/core/modules/social/launch/model.ts";
import { bareTelegram, bareXHandle } from "@blast/core/modules/social/sales/validate.ts";

import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { checksSigner, type LaunchPayment } from "./launch-payment";
import { launchBalanceFacts } from "./launch-facts.tsx";
import { launchPageDock, launchVerb, useLaunchEnd } from "./launch-end.tsx";
import { cx, createSlots } from "../create/cx";
import { BannerField } from "../create/BannerField";
import { CoinMark, CrErr, CrField, CrMessage } from "../create/fields";
import { QuoteMark } from "../create/QuoteMark";
import { FirstBuyBalance } from "./FirstBuyBalance";
import { LaunchMarketCaps } from "./LaunchMarketCaps.tsx";
import { Field } from "./LaunchForm";
import { edit, shown, type Form } from "./launch-form-model";
import { launchFieldsLocked, launchFirstBuyLocked, launchStore, launchPublishAction, selectedPostQuantum, switchLaunchQuote, type LaunchState } from "./launch-store";
import { paymentNumber } from "#web/components/blast-ui/blocks/launch/launch-values.tsx";
import { launchAmount, quoteLabel } from "./launch-format";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import { AdvancedSection, CreatorFees, LaunchSection } from "./LaunchSettings";
import { LaunchUnit as Unit } from "#web/components/blast-ui/blocks/launch/LaunchUnit.tsx";
import styles from "./launch-card.module.css";

const links = [
  { path: "tagline", label: "Tagline", maxLength: 80 },
  { path: "site", label: "Website", maxLength: LAUNCH_LINK_MAX },
  { path: "x_handle", label: "X handle", pre: "@", maxLength: LAUNCH_HANDLE_MAX, normalize: bareXHandle },
  { path: "telegram", label: "Telegram", pre: "t.me/", maxLength: LAUNCH_HANDLE_MAX, normalize: bareTelegram },
  { path: "docs_url", label: "Docs URL", maxLength: LAUNCH_LINK_MAX },
  { path: "audit_url", label: "Audit URL", maxLength: LAUNCH_LINK_MAX },
] as const;

/** Every coin the deployment admits, with its symbol, searchable: we support more than fit in a row. */
function QuotePicker({ form, open, onClose }: Readonly<{ form: Form; open: boolean; onClose: () => void }>) {
  const title = useId();
  const search = useRef<HTMLInputElement>(null);
  return (
    <Sheet
      className={styles.pairSheet}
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
              <QuoteMark size={36} symbol={symbol} />
              <span className={styles.coinTicker}>{symbol}</span>
              {selected && <span className={styles.pairCheck} aria-hidden="true"><CheckIcon strokeWidth={2.6} /></span>}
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
      <CrMessage><CrErr message={shown(form, "quote_type")} path="quote_type" /></CrMessage>
    </div>
  );
}

/** What the page does with the coin's two pictures. */
export type LaunchImageActions = Readonly<{
  onLogo: (file: File) => void;
  onCover?: (file: File) => void;
  onCoverRemove?: () => void;
}>;

export function LaunchCard({
  form,
  onLogo,
  onCover,
  onCoverRemove,
  payment,
}: LaunchImageActions & Readonly<{ form: Form; payment: LaunchPayment }>) {
  const ids = useId();
  const { state, rules } = form;
  const { draft } = state;
  const unit = quoteLabel(draft.quote_type);
  const { amountsHidden } = useShellPrefs();
  const end = useLaunchEnd(form, payment, launchBalanceFacts(payment, amountsHidden), launchVerb(state));
  useEffect(() => {
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", keepFocusedFieldVisible);
    return () => viewport?.removeEventListener("resize", keepFocusedFieldVisible);
  }, []);

  /** Enter in a field launches nothing: only the button does. */
  function stay(event: SyntheticEvent): void {
    event.preventDefault();
  }

  /** Nothing is signed from here: a launch is read once more, whole, and confirmed there. Saving one that is live needs no second look. */
  function launch() {
    if (state.sheetOpen) return;
    if (payment.finish) launchPublishAction.get()?.();
    else if (payment.eligible) launchStore.set({ reviewing: true });
  }

  return (
    <form className={clsx(kitSlots.card, styles.card)} noValidate onSubmit={stay}>
      <TransactionForm aria-label="Coin launch" dock={launchPageDock} {...end} action={{ onPress: launch, ...end.action, "data-launch": "" }}
        inputs={<>
          <IdentityRow form={form} ids={ids} key={state.draftId} onLogo={onLogo} />
          <PairRow form={form} key={"pair-" + state.draftId} />
          <FirstBuy form={form} id={ids + "-buy"} key={draft.quote_type} unit={unit} />
          {/* After the pair that sets them: the coin's own logo and name come first. */}
          <LaunchMarketCaps state={state} rules={rules} />
        </>}
        settings={<>
          <QuantumRow state={state} />
          <DescriptionSection form={form} key={state.draftId} onCover={onCover} onCoverRemove={onCoverRemove} />
          <CreatorFees form={form} />
          <AdvancedSection form={form} />
        </>} />
    </form>
  );
}

/** The first buy's part of the raise. Short whatever is typed: on a phone it shares half a line with the field's name. */
function targetShare(percent: number): string {
  if (percent > 100) return "Over target";
  if (percent < 0.1) return "<0.1% of target";
  return `${percent < 10 ? Math.floor(percent * 10) / 10 : Math.floor(percent)}% of target`;
}

function FirstBuy({ form, id, unit }: Readonly<{ form: Form; id: string; unit: string }>) {
  const { state, issues } = form;
  const { first_buy: buy, graduation_target: target } = state.draft;
  const progress = buy > 0 && target > 0 && !issues.some(issue => issue.section === "buy" || issue.section === "curve");
  return (
    <fieldset className={styles.settings} disabled={launchFirstBuyLocked(state) || state.checkingDraftEdit}>
      <div className={styles.buy}>
        <div className={styles.buyLabel}>
          <div>
            <label htmlFor={id}>First buy</label>
            {/* On the name's own line, so typing an amount moves nothing. */}
            <span className={styles.progress} id={id + "-progress"} role="status">
              {progress ? <span title={`Raise target: ${launchAmount(target)} ${unit}`}>{targetShare(buy / target * 100)}</span> : "Optional"}
            </span>
          </div>
          <span id={id + "-balance"}>
            <FirstBuyBalance accountId={state.accountId} address={state.selfAddress} checkSigner={checksSigner(state)} quote={state.draft.quote_type}><Unit symbol={unit} /></FirstBuyBalance>
          </span>
        </div>
        <Field describedBy={`${id}-balance ${id}-progress`} form={form} id={id} label={`Your first buy in ${unit}`} path="first_buy" suf={<Unit symbol={unit} />} type="money" />
        <CrMessage><CrErr message={shown(form, "first_buy")} path="first_buy" /></CrMessage>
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
  const logoError = state.logoFailed ? "Upload again" : shown(form, "logo");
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
            {logo ? <CoinMark draft={draft} logo={logo} size="s112" /> : <span className={styles.uploadLabel}><UploadIcon strokeWidth={2} />Upload logo<span>Required</span></span>}
            {state.logoPreview && <span className={styles.uploading}><Spinner /></span>}
            {logo && !state.logoPreview && <span aria-hidden="true" className={clsx(cx("cr-logo-badge"), styles.upload)}>
              <UploadIcon strokeWidth={2} />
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
          <CrMessage><CrErr message={logoError} path="logo" /></CrMessage>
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
function DescriptionSection({ form, onCover, onCoverRemove }: Omit<LaunchImageActions, "onLogo"> & Readonly<{ form: Form }>) {
  const ids = useId();
  const { state } = form;
  const { draft } = state;
  const descriptionError = shown(form, "description");
  const wrong = descriptionError || links.some((link) => shown(form, link.path));
  const written = draft.description || state.cover || state.coverPreview || links.some((link) => draft[link.path]);
  return (
    <LaunchSection icon={written ? <CheckIcon strokeWidth={2.6} /> : <PlusIcon strokeWidth={2.2} />} locked={launchFieldsLocked(state)} name="Description & links" open={state.descriptionOpen} value={written ? "Added" : "Optional"}
      warning={wrong ? "Check details" : undefined} onToggle={() => launchStore.set({ descriptionOpen: !state.descriptionOpen })}>
      <CrField label="Description" htmlFor={ids + "-desc"} error={<CrErr message={descriptionError} path="description" />}>
        <TextArea id={ids + "-desc"} aria-label="Description" aria-invalid={Boolean(descriptionError) || undefined}
          aria-describedby={descriptionError ? "cr-error-description" : undefined}
          className={styles.about} data-f="description"
          maxLength={LAUNCH_DESCRIPTION_MAX} placeholder="What’s your coin about?" rows={3}
          onChange={(event) => edit({ description: event.currentTarget.value })} value={draft.description} />
      </CrField>
      <BannerField busy={state.coverRemoving} disabled={state.saveConflict} key={state.editorEpoch} onPick={onCover} onRemove={onCoverRemove} state={state} />
      <div className={styles.fields}>
        {links.map(link => <CrField key={link.path} label={link.label} htmlFor={ids + link.path}
          error={<CrErr message={shown(form, link.path)} path={link.path} />}>
          <Field form={form} id={ids + link.path} label={link.label} maxLength={link.maxLength} path={link.path} pre={"pre" in link ? link.pre : undefined}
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
