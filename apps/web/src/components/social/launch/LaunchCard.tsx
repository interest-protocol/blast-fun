"use client";

import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { Fragment, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";

import { PayMark } from "#web/components/blast-ui/blocks/trade/PayMark.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Button, IconButton } from "#web/components/blast-ui/Button.tsx";
import { Collapse } from "#web/components/blast-ui/Collapse.tsx";
import { CoinPostQuantumMark } from "#web/components/blast-ui/CoinPostQuantumMark.tsx";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { ControlChevron } from "#web/components/blast-ui/ControlChevron.tsx";
import { FieldGroup, FileField, SelectField, TextArea, TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { Switch } from "#web/components/blast-ui/kit/Switch.tsx";
import { memeAtomicSupply } from "@interest-protocol/blast-sdk/launchpad/template";
import { launchPostQuantumTermsSchema } from "@blast/core/web/contracts/launch.ts";
import { groupedExact } from "@blast/core/lib/exact-amount.ts";
import { keepFocusedFieldVisible, revealControl } from "./launch-reveal";
import { Popover, PopoverSurface } from "#web/components/blast-ui/Popover.tsx";
import { Sheet, SheetClose, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { Glass } from "#web/components/blast-ui/kit/Glass.tsx";
import { AlertCircleIcon, CheckIcon, PlusIcon, SearchIcon } from "#web/components/blast-ui/Icons.tsx";
import { ppmPct } from "@blast/core/web/format.ts";
import {
  LAUNCH_DESCRIPTION_MAX,
  LAUNCH_HANDLE_MAX,
  launchCreatorFeeRecipient,
  launchFeeTotalBps,
  LAUNCH_LINK_MAX,
  LAUNCH_VENUES,
  launchFigures,
  launchSplit,
  launchVenueTiers,
  pct,
  type LaunchIssue,
  type LaunchRecipient,
  type LaunchVenue,
} from "@blast/core/modules/social/launch/model.ts";
import { bareTelegram, bareXHandle } from "@blast/core/modules/social/sales/validate.ts";

import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { checksSigner, useLaunchPayment, type LaunchPayment } from "./launch-payment";
import { UploadIcon } from "../create/create-icons";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { cx, createSlots } from "../create/cx";
import { CoinMark, CrErr, CrField, CrSeg } from "../create/fields";
import { QuoteMark } from "../create/QuoteMark";
import { FirstBuyBalance } from "./FirstBuyBalance";
import { CreatorRecipientField, Field } from "./LaunchForm";
import { edit, shown, type Form } from "./launch-form-model";
import { launchFieldsLocked, launchFirstBuyLocked, advancedRowOfIssue, isCreatorRecipientIssue, visibleIssues, toggleLaunchAdvancedRow, launchStore, launchPublishAction, selectedPostQuantum, switchLaunchQuote, reviewLaunch, type LaunchState } from "./launch-store";
import { launchBlockedReason } from "./launch-review-model";
import { compact, creatorRecipientLabel, launchAmount, quoteLabel } from "./launch-format";
import styles from "./launch-card.module.css";

/**
 * `/launch` as one page (Jose, 2026-12-12): the three things a coin needs are
 * in reach — picture, name, ticker — the links sit beside them because every
 * coin has them, and everything the contracts let a creator change folds into
 * Advanced. Nothing here is new behaviour: the fields, their checks and the
 * publish flow are the ones the stepped form used.
 */

type LinkKind = "x" | "telegram" | "site";

const LINKS: readonly Readonly<{
  kind: LinkKind;
  path: "x_handle" | "telegram" | "site";
  label: string;
  prefix: string;
  mark: ReactNode;
}>[] = [
  {
    kind: "x",
    path: "x_handle",
    label: "X",
    prefix: "x.com/",
    mark: <XMark />,
  },
  {
    kind: "telegram",
    path: "telegram",
    label: "Telegram",
    prefix: "t.me/",
    mark: <TelegramMark />,
  },
  {
    kind: "site",
    path: "site",
    label: "Site",
    prefix: "https://",
    mark: <SiteMark />,
  },
];

function XMark() {
  return (
    <svg aria-hidden="true" className={styles.lmark} fill="currentColor" viewBox="0 0 24 24">
      <path d="M18.9 2H22l-7 8 8.2 12h-6.4l-5-7.3L5.9 22H2.8l7.5-8.6L2.4 2h6.6l4.5 6.6zm-1.1 18h1.7L7.3 3.8H5.4z" />
    </svg>
  );
}
function TelegramMark() {
  return (
    <svg aria-hidden="true" className={styles.lmark} fill="currentColor" viewBox="0 0 24 24">
      <path d="M21.9 4.3 18.6 20c-.2 1.1-.9 1.4-1.8.9l-5-3.7-2.4 2.3c-.3.3-.5.5-1 .5l.4-5.1 9.3-8.4c.4-.4-.1-.6-.6-.2L6.1 13.6 1.2 12c-1.1-.3-1.1-1 .2-1.5l19.1-7.4c.9-.3 1.7.2 1.4 1.2z" />
    </svg>
  );
}
function SiteMark() {
  return (
    <svg aria-hidden="true" className={styles.lmark} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.6 2.5 15.4 0 18M12 3c-2.5 2.6-2.5 15.4 0 18" />
    </svg>
  );
}

/** The value a creator typed, without the part of the link they cannot change. */
const LINK_NORMALIZE: Readonly<Record<LinkKind, (value: string) => string>> = {
  x: (value) => bareXHandle(value),
  telegram: (value) => bareTelegram(value),
  site: (value) => value.replace(/^https?:\/\//i, ""),
};

/** Keep a full-size trigger in place, even on a phone with three saved links. */
function LinkSlot({ form, link }: Readonly<{ form: Form; link: (typeof LINKS)[number] }>) {
  const [open, setOpen] = useState(false);
  const value = String(form.state.draft[link.path] ?? "");
  const error = shown(form, link.path);
  const label = `${link.label} link`;
  const locked = launchFieldsLocked(form.state);
  const errorId = error ? `cr-error-${link.path}` : undefined;
  const hasValue = value !== "";
  const changeOpen = (next: boolean) => {
    if (!next) launchStore.touch(link.path);
    setOpen(next);
  };
  return (
    <Popover.Root open={open && !locked} onOpenChange={changeOpen}>
      <Popover.Trigger
        aria-describedby={errorId}
        aria-label={hasValue ? `${label}, ${value}` : link.label}
        className={styles.slot}
        data-f={link.path}
        data-invalid={error !== "" || undefined}
        data-set={hasValue || undefined}
        disabled={locked}
        render={<Button variant="ghost" />}
        title={error || value || label}
      >
        {link.mark}
        <span className="sr-only" data-kind={link.kind}>{value || link.label}</span>
        {value && !error ? <CheckIcon aria-hidden="true" /> : null}
      </Popover.Trigger>
      <LinkEditor errorId={errorId} link={link} locked={locked} onClose={() => changeOpen(false)} value={value} />
    </Popover.Root>
  );
}

function LinkEditor({ errorId, link, locked, onClose, value }: Readonly<{
  errorId?: string;
  link: (typeof LINKS)[number];
  locked: boolean;
  onClose: () => void;
  value: string;
}>) {
  const input = useRef<HTMLInputElement>(null);
  const label = `${link.label} link`;
  return (
    <PopoverSurface
      positioner={{ className: styles.linkLayer, collisionPadding: 12, sideOffset: 8 }}
      popup={{ "aria-label": label, className: styles.linkEditor, initialFocus: () => input.current }}
    >
      <FieldGroup className={styles.linkField} size="lg">
        <span aria-hidden="true">{link.prefix}</span>
        <TextField
          aria-describedby={errorId}
          aria-invalid={errorId ? true : undefined}
          aria-label={label}
          autoCapitalize="none"
          autoComplete="off"
          disabled={locked}
          maxLength={link.kind === "site" ? LAUNCH_LINK_MAX : LAUNCH_HANDLE_MAX}
          onChange={(event) => edit({ [link.path]: LINK_NORMALIZE[link.kind](event.currentTarget.value) })}
          onKeyDown={(event) => {
            if (!event.nativeEvent.isComposing && event.key === "Enter") onClose();
          }}
          ref={input}
          spellCheck={false}
          value={value}
        />
      </FieldGroup>
      <div className={styles.linkActions}>
        {value ? (
          <Button aria-label={`Remove the ${link.label} link`} disabled={locked} onClick={() => {
            edit({ [link.path]: "" });
            onClose();
          }} variant="ghost">Remove</Button>
        ) : null}
        <Popover.Close render={<Button variant="secondary" />}>Done</Popover.Close>
      </div>
    </PopoverSurface>
  );
}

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
    const needle = query.trim().toLowerCase();
    return needle === "" ? quotes : quotes.filter((quote) => quoteLabel(quote).toLowerCase().includes(needle));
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
              {quote === form.state.draft.quote_type ? <CheckIcon aria-hidden="true" /> : null}
            </Button>
          ))}
      </div>
    </div>
  );
}

/**
 * Keys a recipient by what it says, plus how many rows before it said the same
 * thing. Content alone is not enough: two rows can agree on wallet, label and
 * share — a validation error, and a state the creator passes through while
 * typing the second one — and React warns on a repeated key even where the
 * rows render identically. I argued that reuse between identical rows changes
 * nothing, which is true and beside the point; the warning is its own defect,
 * and `LaunchCard.test.tsx` now fails on it rather than on the argument.
 *
 * The position of a row that differs from its siblings never enters its key,
 * so reordering the list keeps every row's identity.
 */
function keyedRecipients(rows: readonly LaunchRecipient[]): readonly { key: string; recipient: LaunchRecipient }[] {
  const said = new Map<string, number>();
  return rows.map((recipient) => {
    const says = `${recipient.address}|${recipient.label}|${recipient.bps}`;
    const before = said.get(says) ?? 0;
    said.set(says, before + 1);
    return { key: before === 0 ? says : `${says}#${before}`, recipient };
  });
}

function Unit({ symbol }: Readonly<{ symbol: string }>) {
  if (symbol === "SUI") {
    return (
      <span className={styles.sui} title={symbol}>
        <PayMark pay="sui" size={16} /><span className="sr-only">{symbol}</span>
      </span>
    );
  }
  return <span className={styles.unit} title={symbol}><QuoteMark size={18} symbol={symbol} />{symbol}</span>;
}

/** Only the body locks while publishing. Reading a setting or copying a recipient stays available. */
function AdvancedRow({ aside, children, locked, name, open, onToggle, value, warning }: Readonly<{
  aside?: ReactNode;
  children: ReactNode;
  locked: boolean;
  name: string;
  open: boolean;
  onToggle: () => void;
  value: ReactNode;
  warning?: string;
}>) {
  const id = useId();
  return (
    <div className={styles.section}>
      <Button aria-controls={id} aria-expanded={open} className={styles.advRow} size="lg" onClick={() => {
        onToggle();
        if (!open) revealControl(id);
      }} variant="ghost">
        <span className={styles.advName}>{name}</span>
        <span className={styles.advValue} data-warning={warning || undefined}>
          {warning ? <><AlertCircleIcon aria-hidden="true" />{warning}</> : value}
        </span>
        <ControlChevron />
      </Button>
      <Collapse data-advanced-panel="" id={id} open={open}>
        <div className={styles.advBody}>
          <fieldset className={styles.settings} disabled={locked}>{children}</fieldset>
          {aside}
        </div>
      </Collapse>
    </div>
  );
}

function advancedWarnings(form: Form) {
  const feeTotal = launchFeeTotalBps(form.state.draft);
  const errors = visibleIssues(form.state, form.issues).map(advancedRowOfIssue);
  const allocationIssues = form.issues.filter(issue => issue.section === "split" && issue.path.startsWith("recipients"));
  const feeRecipientIssues = form.issues.filter(issue => issue.path.startsWith("fee_recipients"));
  const curveWarning = allocationIssues.length || errors.includes("curve") ? "Check graduation" : undefined;
  const poolWarning = errors.includes("pool") ? "Check pool" : undefined;
  const feeWarning = feeTotal !== 10_000 ? `${pct(feeTotal)} total` : feeRecipientIssues.length || errors.includes("fees") ? "Check fees" : undefined;
  const warning = curveWarning || poolWarning || feeWarning;
  return { feeTotal, allocationIssues, feeRecipientIssues, curveWarning, poolWarning, feeWarning, warning };
}

function CreatorFees({ form, locked }: Readonly<{ form: Form; locked: boolean }>) {
  const { draft, recipientOpen, context } = form.state;
  const recipient = launchCreatorFeeRecipient(draft);
  const available = context.creator_x_available === true;
  const fallback = recipient.kind === "account" ? "Your Blast account" : "Your wallet";
  const issue = form.state.missingCreatorX || form.issues.some(isCreatorRecipientIssue);
  const mark = <><XMark /><span className="sr-only">X </span></>;
  const value = recipient.kind === "x" ? <>{mark}@{recipient.handle}</>
    : recipient.kind === "address" ? creatorRecipientLabel(draft)
    : available && !locked ? <>{recipient.kind === "account" ? "Blast account" : "Your wallet"} or {mark}<span className={styles.account}>account</span></> : fallback;
  return (
    <AdvancedRow
      locked={locked}
      name="Creator fees"
      open={recipientOpen}
      onToggle={() => launchStore.set({ recipientOpen: !recipientOpen })}
      value={value}
      warning={issue ? "Check recipient" : undefined}
    >
      <CreatorRecipientField form={form} xAvailable={available} />
    </AdvancedRow>
  );
}

function AdvancedSection({ form, ids, locked, reset }: Readonly<{ reset?: ReactNode; form: Form; ids: string; locked: boolean }>) {
  const id = useId();
  const { advancedOpen: advOpen, advancedRows } = form.state;
  const { draft } = form.state;
  const rules = form.rules;
  const unit = quoteLabel(draft.quote_type);
  const split = launchSplit(draft, rules);
  const tiers = launchVenueTiers(rules, draft.venue, draft.quote_type);
  const creatorRecipient = creatorRecipientLabel(draft);
  const creatorLabel = creatorRecipient ? `${creatorRecipient} keeps` : "You keep";

  const available = LAUNCH_VENUES.filter(venue => launchVenueTiers(rules, venue, draft.quote_type).length);
  const { feeTotal, allocationIssues, feeRecipientIssues, curveWarning, poolWarning, feeWarning, warning } = advancedWarnings(form);
  return (
    <div className={styles.advanced}>
      <Button
        aria-controls={id}
        aria-expanded={advOpen}
        className={styles.advToggle}
        size="lg"
        onClick={() => {
          launchStore.set({ advancedOpen: !advOpen });
          if (!advOpen) revealControl(id);
        }}
        variant="ghost"
      >
        <span className={styles.advName}>Advanced</span>
        <span className={styles.advValue} data-warning={warning || undefined}>
          {warning ? <><AlertCircleIcon aria-hidden="true" />{warning}</> : "Graduation, pool & fees"}
        </span>
        <ControlChevron />
      </Button>
      <Collapse data-advanced-panel="" id={id} open={advOpen}>
        <AdvancedRow
          locked={locked}
          name="Graduation"
          onToggle={() => toggleLaunchAdvancedRow("curve")}
          open={advancedRows.includes("curve")} warning={curveWarning}
          value={<>Target {launchAmount(draft.graduation_target)} <Unit symbol={unit} /></>}
        >
          <div className={styles.fields}>
            <CrField error={<CrErr message={shown(form, "virtual_quote")} path="virtual_quote" />} htmlFor={`${ids}-v`} label="Starting liquidity">
              <Field form={form} id={`${ids}-v`} label={`Starting liquidity in ${unit}`} path="virtual_quote" suf={<Unit symbol={unit} />} type="money" />
            </CrField>
            <CrField error={<CrErr message={shown(form, "graduation_target")} path="graduation_target" />} htmlFor={`${ids}-t`} label="Raise target">
              <Field form={form} id={`${ids}-t`} label={`Raise target in ${unit}`} path="graduation_target" suf={<Unit symbol={unit} />} type="money" />
            </CrField>
            <CrField error={<CrErr message={shown(form, "curve_bps")} path="curve_bps" />} htmlFor={`${ids}-curve`} label="Curve allocation">
              <Field form={form} id={`${ids}-curve`} label="Curve allocation (% of supply)" path="curve_bps" suf="%" type="pct" />
            </CrField>
            <CrField error={<CrErr message={shown(form, "pool_bps")} path="pool_bps" />} htmlFor={`${ids}-pool`} label="Pool allocation">
              <Field form={form} id={`${ids}-pool`} label="Pool allocation (% of supply)" path="pool_bps" suf="%" type="pct" />
            </CrField>
          </div>
          <div className={styles.allocation}>
            <span>{compact(Number(memeAtomicSupply(draft.decimals)) / 10 ** draft.decimals)} total supply</span>
            <span>Blast {pct(split.protocol_bps)}</span>
            {split.allocated_bps > 0 && <span>Recipients {pct(split.allocated_bps)}</span>}
            {split.unallocated_bps > 0 && <span>Burned {pct(split.unallocated_bps)}</span>}
          </div>
          {allocationIssues.map(issue => <CrErr key={issue.path} message={issue.message} path={issue.path} />)}
        </AdvancedRow>

        <AdvancedRow locked={locked} name="Pool" onToggle={() => toggleLaunchAdvancedRow("pool")} open={advancedRows.includes("pool")} warning={poolWarning} value={<><DexIdentity venue={draft.venue} /> · {ppmPct(draft.pool_fee)}</>}>
          <div className={styles.fields}>
            <CrField error={<CrErr message={shown(form, "venue")} path="venue" />} label="Venue">
              {available.length === 1 && available[0] === draft.venue ? (
                <div className={styles.provider}><DexIdentity size={20} venue={draft.venue} /></div>
              ) : <CrSeg
                disabled={(venue: LaunchVenue) => launchVenueTiers(rules, venue, draft.quote_type).length === 0}
                label="Pool venue"
                onChange={(venue: LaunchVenue) => {
                  const fees = launchVenueTiers(rules, venue, draft.quote_type);
                  edit({
                    venue,
                    pool_fee: fees.some(([, fee]) => fee === draft.pool_fee) ? draft.pool_fee : (fees.at(-1)?.[1] ?? draft.pool_fee),
                  });
                }}
                options={LAUNCH_VENUES.map((venue) => [venue, <DexIdentity key={venue} venue={venue} />] as const)}
                value={draft.venue}
              />}
            </CrField>
            <CrField error={<CrErr message={shown(form, "pool_fee")} path="pool_fee" />} htmlFor={`${ids}-fee`} label="Pool fee">
              <SelectField
                data-f="pool_fee"
                disabled={tiers.length === 0}
                id={`${ids}-fee`}
                onChange={(event) => edit({ pool_fee: Number(event.currentTarget.value) })}
                size="lg"
                value={draft.pool_fee}
              >
                {!tiers.some(([, fee]) => fee === draft.pool_fee) ? (
                  <option disabled value={draft.pool_fee}>
                    {ppmPct(draft.pool_fee)} (unavailable)
                  </option>
                ) : null}
                {tiers.map(([, fee]) => (
                  <option key={fee} value={fee}>
                    {ppmPct(fee)}
                  </option>
                ))}
              </SelectField>
            </CrField>
          </div>
        </AdvancedRow>

        <AdvancedRow
          aside={
            draft.fee_recipients.length > 0 ? (
              <div className={styles.fields}>
              {/* Counted by the total and by the publish guard, so shown: four
                  fields summing to 80% sat over "Adds up to 100%" with the
                  missing fifth share nowhere on the page. Editing them is the
                  recipients work; reading them is not optional. */}
              {keyedRecipients(draft.fee_recipients).map(({ key, recipient }) => (
                <Fragment key={key}>
                  <span className={styles.fieldsLabel}>
                    {recipient.label || "Also paid"}
                    {recipient.address ? (
                      <CopyAddress className={styles.recipientAddress} copyLabel="Copy this address" inline value={recipient.address} />
                    ) : null}
                  </span>
                  <span className={styles.recipientShare}>{pct(recipient.bps)}</span>
                </Fragment>
              ))}
              </div>
            ) : null
          }
          locked={locked}
          name="Fees"
          onToggle={() => toggleLaunchAdvancedRow("fees")}
          open={advancedRows.includes("fees")} warning={feeWarning}
          value={`${creatorRecipient ?? "You"} ${pct(draft.creator_fee_bps)} · holders ${pct(draft.holders_fee_bps)}`}
        >
          <div className={styles.feeFields}>
            <CrField
              error={<CrErr message={shown(form, "creator_fee_bps")} path="creator_fee_bps" />}
              htmlFor={`${ids}-you`}
              label={creatorLabel}
            >
              <Field form={form} id={`${ids}-you`} label={`${creatorLabel} (% of pool fees)`} path="creator_fee_bps" suf="%" type="pct" />
            </CrField>
            <CrField error={<CrErr message={shown(form, "holders_fee_bps")} path="holders_fee_bps" />} htmlFor={`${ids}-hold`} label="Holders">
              <Field form={form} id={`${ids}-hold`} label="Holders (% of pool fees)" path="holders_fee_bps" suf="%" type="pct" />
            </CrField>
            <CrField error={<CrErr message={shown(form, "auto_lp_fee_bps")} path="auto_lp_fee_bps" />} htmlFor={`${ids}-lp`} label="Back into the pool">
              <Field form={form} id={`${ids}-lp`} label="Back into the pool (% of fees)" path="auto_lp_fee_bps" suf="%" type="pct" />
            </CrField>
            <CrField error={<CrErr message={shown(form, "burn_fee_bps")} path="burn_fee_bps" />} htmlFor={`${ids}-burn`} label="Burned">
              <Field form={form} id={`${ids}-burn`} label="Burned (% of pool fees)" path="burn_fee_bps" suf="%" type="pct" />
            </CrField>
            <span className={styles.fieldsLabel}>Adds up to</span>
            <span className={styles.total} data-over={feeTotal !== 10_000 || undefined}>
              {pct(feeTotal)}
            </span>
          </div>
          <CrErr message={feeTotal === 10_000 ? "" : `${feeTotal > 10_000 ? "Reduce" : "Increase"} the split by ${pct(Math.abs(10_000 - feeTotal)).slice(0, -1)} percentage points.`} path="fee_total" />
          {feeRecipientIssues.map(issue => <CrErr key={issue.path} message={issue.message} path={issue.path} />)}
        </AdvancedRow>
        {reset}
      </Collapse>
    </div>
  );
}

function PairMark({ symbol }: Readonly<{ symbol: string }>) {
  const iconOnly = symbol === "SUI" || symbol === "USDC";
  return (
    <>
      <QuoteMark size={symbol === "SUI" ? 28 : 24} symbol={symbol} />
      <span className={iconOnly ? "sr-only" : undefined}>{symbol}</span>
    </>
  );
}

/**
 * The coin a creator raises in: the two we expect in the row, every other one
 * the deployment admits behind More, searchable — we support more than fit.
 */
function PairRow({ form }: Readonly<{ form: Form }>) {
  const { draft } = form.state;
  const rules = form.rules;
  const pairId = useId();
  const shortlist = rules.quotes.slice(0, 2);
  const [picking, setPicking] = useState(false);
  const picked = shortlist.includes(draft.quote_type) ? null : draft.quote_type;
  return (
    <>
      <div aria-labelledby={pairId} className={styles.pair} role="group">
        <span className={styles.pairLabel} id={pairId}>Trading pair</span>
        <Glass className={styles.seg}>
          {shortlist.map((quote) => (
            <Button
              title={quoteLabel(quote)}
              aria-pressed={quote === draft.quote_type}
              className={styles.segButton}
              key={quote}
              onClick={() => switchLaunchQuote(quote, rules)}
              variant="segment"
            >
              <PairMark symbol={quoteLabel(quote)} />
              {quote === draft.quote_type && <CheckIcon aria-hidden="true" className={styles.selectedPair} />}
            </Button>
          ))}
          {rules.quotes.length > shortlist.length ? (
            <Button
              aria-expanded={picking}
              aria-haspopup="dialog"
              aria-pressed={picked !== null}
              className={styles.segButton}
              data-more=""
              title={picked ? quoteLabel(picked) : "More trading pairs"}
              onClick={() => setPicking(true)}
              variant="segment"
            >
              {picked ? <PairMark symbol={quoteLabel(picked)} /> : "More"}
              {picked && <CheckIcon aria-hidden="true" className={styles.selectedPair} />}
              <ControlChevron />
            </Button>
          ) : null}
        </Glass>
      </div>
      <QuotePicker form={form} onClose={() => setPicking(false)} open={picking && !launchFieldsLocked(form.state)} />
    </>
  );
}

/**
 * The launch page's one card. The engine underneath — the draft store, its
 * checks, the saved draft and the publishing sheet — is the stepped form's,
 * so this changes what a creator sees and not what launching does.
 */
export function LaunchCard({
  form,
  reset,
  onLogo,
}: Readonly<{
  form: Form;
  reset?: ReactNode;
  onLogo: (file: File) => void;
}>) {
  const payment = useLaunchPayment(form.state, form.issues);
  const ids = useId();
  const { state, rules } = form;
  const { draft } = state;
  const unit = quoteLabel(draft.quote_type);
  // What a started launch has already sent is fixed; the first buy and Launch are not.
  const locked = launchFieldsLocked(state);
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
      <IdentityRow form={form} ids={ids} key={state.draftId} onLogo={onLogo} />
      {/* Under the row, not inside a pill: three pills share one line, and a
          sentence in the third of them at 390px squeezed the handle to "@l"
          and wrapped over five lines.

          Each line opens with its link's name. Two links can be wrong at
          once, and then the creator has two red pills and two sentences with
          nothing but their order tying one to the other — order a screen
          reader does not read out and a glance does not follow. */}
      {LINKS.some((link) => shown(form, link.path)) ? (
        <div className={styles.linkErrors}>
          {LINKS.map((link) => {
            const message = shown(form, link.path);
            return message ? (
              // The name goes *inside* the status element, not in front of
              // it: a screen reader announces the status, so a name outside
              // it is read at some other time or not at all — and the name is
              // the whole point when two links are wrong at once. Same id and
              // role as `CrErr`, because the pills point at this id.
              <p className={clsx(cx("cr-err"), styles.linkError)} data-err={link.path} id={`cr-error-${link.path}`} key={link.kind} role="status">
                <b className={styles.linkErrorWho}>{`${link.label} `}</b>
                <DiagnosticText message={message} />
              </p>
            ) : null;
          })}
        </div>
      ) : null}

      <fieldset className={styles.settings} disabled={locked}>
        <PairRow form={form} key={`pair-${state.draftId}`} />
      </fieldset>
      <dl className={styles.summary}>
        <div><dt>Opening FDV</dt><dd>{figures ? <>{compact(figures.opening)} <Unit symbol={unit} /></> : "—"}</dd></div>
        <div><dt>Graduation FDV</dt><dd>{figures ? <>{compact(figures.terminal)} <Unit symbol={unit} /></> : "—"}</dd></div>
        <div><dt>{creatorRecipientLabel(draft) ? "Creator fee share" : <>Your <span className={styles.detail}>pool </span>fee share</>}</dt><dd>{pct(draft.creator_fee_bps)}</dd></div>
      </dl>
      <div className={styles.options}>
        <CreatorFees form={form} locked={locked} />
        <FirstBuy form={form} id={`${ids}-buy`} unit={unit} />
        <QuantumRow state={state} />
      </div>
      <AdvancedSection form={form} ids={ids} locked={locked} reset={reset} />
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
            {draft.description ? <CheckIcon aria-hidden="true" /> : <PlusIcon aria-hidden="true" />}Description
          </Button>
          {LINKS.map((link) => (
            <LinkSlot form={form} key={link.kind} link={link} />
          ))}
        </div>
      </div>
      <Collapse id={descriptionId} open={state.descriptionOpen} data-advanced-panel="">
        <TextArea aria-label="Description" aria-invalid={Boolean(descriptionError) || undefined}
          aria-describedby={descriptionError ? "cr-error-description" : undefined}
          className={styles.about} data-f="description" disabled={locked}
          maxLength={LAUNCH_DESCRIPTION_MAX} placeholder="What’s your coin about?" rows={3}
          onBlur={() => launchStore.touch("description")}
          onChange={(event) => edit({ description: event.currentTarget.value })} value={draft.description} />
      </Collapse>
      {descriptionError && <CrErr message={descriptionError} path="description" />}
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
        <span>Post-quantum<span className={styles.detail}> publishing</span></span>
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

function paymentAmounts(costs: LaunchPayment["costs"]) {
  const number = (atoms: bigint | null | undefined, scale = 9, symbol = "SUI", holding = false) => {
    if (atoms == null) return "—";
    const exact = groupedExact({ n: atoms, scale }, scale);
    return <span title={exact + " " + symbol}>{paymentNumber(atoms, scale, holding)} <Unit symbol={symbol} /></span>;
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
  const total = atSigning ? costs?.own : costs?.required;
  return (
    <div>
      <dl className={styles.charges} aria-label="Launch payment">
        <PaymentRow label={quantum ? "Launch fee" : "Creation fee"}>{number(costs?.fee)}</PaymentRow>
        <PaymentRow label={atSigning ? "Network gas" : "Gas reserve"}>
          {atSigning ? "At signing" : number(payment.restoring ? null : costs?.gas)}
        </PaymentRow>
        {costs && hasBuy && <PaymentRow label="First buy">{buyAmount(costs.buy)}</PaymentRow>}
        <PaymentRow label="Required balance" total>
          {number(payment.restoring ? null : total)}
          {costs?.separate && <> + {buyAmount(costs.buy)}</>}
          {!payment.restoring && costs && atSigning && " + gas"}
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
