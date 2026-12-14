"use client";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import clsx from "clsx";
import { LOGO_GUIDE, walletLabel } from "#web/components/social/create/create-field-model.ts";

import { useId, useRef, useState, type ChangeEvent, type ReactNode } from "react";

import { useRowKeys } from "#web/components/ui-libraries/use-row-keys.ts";
import { DisclosureButton, IconButton } from "#web/components/blast-ui/Button.tsx";
import { useFeedbackReveal } from "#web/components/blast-ui/feedback-motion.ts";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { BlastMenu, BlastMenuRadioGroup, BlastMenuRadioItem, BlastMenuTrigger } from "#web/components/blast-ui/BlastMenu.tsx";
import { Collapse } from "#web/components/blast-ui/Collapse.tsx";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { FileField, SelectField, TextArea } from "#web/components/blast-ui/kit/FormFields.tsx";
import { CheckIcon, CloseIcon } from "#web/components/blast-ui/Icons.tsx";
import { fieldNumber, NO_VALUE, ppmPct } from "@blast/core/web/format.ts";
import { venueName } from "@blast/core/lib/format.ts";
import { SALE_COVER_MAX_BYTES } from "@blast/core/web/contracts/sales.ts";
import {
  LAUNCH_CREATOR_RECIPIENT_MAX,
  LAUNCH_DESCRIPTION_MAX,
  LAUNCH_MAX_RECIPIENTS,
  LAUNCH_VENUES,
  launchCreatorFeeRecipient,
  launchAmountDecimals,
  launchFigures,
  launchRecipientLimit,
  launchSplit,
  launchFeeTotalBps,
  launchVenueTiers,
  pct,
  poolQuoteBps,
  sumBps,
  type LaunchDraft,
  type LaunchIssue,
  type LaunchRecipient,
  type LaunchVenue,
} from "@blast/core/modules/social/launch/model.ts";
import { bareTelegram, bareXHandle } from "@blast/core/modules/social/sales/validate.ts";

import { LockIcon, UploadIcon } from "../create/create-icons";
import { cx, createSlots } from "../create/cx";
import { CoinMark, CrErr, CrField, CrIn, CrSeg, FoldList, FoldSection, PhoneCoverGuide, SplitSummary, useFold, type Fold } from "../create/fields";
import type { FieldType } from "../create/create-field-model";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import { QuoteMark } from "../create/QuoteMark";
import { splitShades } from "../create/create-colors.ts";
import { amountsUnpriced, goToLaunchStep, launchStore, reviewLaunch, switchLaunchQuote, typeLaunchField } from "./launch-store";
import { edit, shown, type Form } from "./launch-form-model";
import { compact, creatorRecipientLabel, launchAmount, poolOpensAtGraduation, poolPriceDifference, quoteLabel } from "./launch-format";
import { lcx, launchSlots } from "./lcx";

/** The description count appears from 90% of the limit; `maxLength` stops typing past it. */
const DESCRIPTION_COUNT_FROM = Math.floor(LAUNCH_DESCRIPTION_MAX * 0.9);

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

export function Field(props: Readonly<{ form: Form; path: string; type: FieldType; label: string; id?: string; placeholder?: string; maxLength?: number; pre?: ReactNode; suf?: ReactNode; className?: string; normalize?: (value: string) => string; describedBy?: string; size?: "md" | "lg" }>) {
  const { form, path, normalize } = props;
  const error = shown(form, path);
  return (
    <CrIn
      addressError={props.type === "addr" ? error : undefined}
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

/** A step's card; with `fold`, a secondary card is one row that shows its `value` and opens in place. */
function Card({ id, title, aside, children, fold, value }: Readonly<{ id: string; title: string; aside?: ReactNode; children: ReactNode; fold?: Fold; value?: ReactNode }>) {
  if (fold) {
    return (
      <FoldSection fold={fold} id={id} sectionId={`lc-${id}`} title={title} value={value}>
        {aside ? <p className={cx("cr-detail")}>{aside}</p> : null}
        {children}
      </FoldSection>
    );
  }
  const heading = `lc-${id}-title`;
  return (
    <section aria-labelledby={heading} className={cx("card cr-card cr-g")} data-sec={id} id={`lc-${id}`} tabIndex={-1}>
      {aside ? <div className={cx("cr-card-head")}><h2 id={heading}>{title}</h2><span>{aside}</span></div> : <h2 id={heading}>{title}</h2>}
      {children}
    </section>
  );
}

/** A folded card's row: open while a field in one of its issue sections shows an error. */
function useSectionFold(form: Form, ...sections: readonly LaunchIssue["section"][]): Fold {
  const sectionSet = new Set(sections);
  return useFold(form.issues.filter((issue) => sectionSet.has(issue.section) && shown(form, issue.path) !== "").map((issue) => issue.path).join(" "), 0);
}

/** A locked tile: Blast's share, set by the deployed contracts. */
function Locked({ text }: Readonly<{ text: string }>) {
  return <span className={cx("cr-tile-value locked")}>{text}<span aria-label="Locked, set by Blast" className={cx("cr-lock")} role="img"><LockIcon /></span></span>;
}

/** A figure tile; `value` is its own element (a field, `Locked`, or `Figure`). */
function Tile({ color, label, value, sub, locked }: Readonly<{ color: string; label: string; value: ReactNode; sub?: ReactNode; locked?: boolean }>) {
  return (
    <div className={cx("cr-tile", locked && "locked")}>
      <span className={cx("cr-tile-label")}><span aria-hidden="true" className={cx("dot cr-color")} data-cr-color={color} />{label}</span>
      {value}
      {sub ? <span className={cx("cr-tile-sub")}>{sub}</span> : null}
    </div>
  );
}

const Figure = ({ text }: Readonly<{ text: string }>) => <span className={cx("cr-tile-value")}>{text}</span>;

// ---------- Coin ----------

export function CoinStep({ form, onLogo }: Readonly<{ form: Form; onLogo: (file: File) => void }>) {
  const ids = useId();
  const { draft } = form.state;
  const descriptionError = shown(form, "description");
  const logo = form.state.logoPreview ?? form.state.logoUrl;
  const file = useRef<HTMLInputElement>(null);
  const [advanced, setAdvanced] = useState(false);
  const open = advanced || shown(form, "decimals") !== "" || shown(form, "sell_burn_bps") !== "";
  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (picked) onLogo(picked);
  };
  return (
    <>
    <Card id="coin" title="Coin">
      <div className={cx("cr-ident")}>
        <div className={cx("cr-logo-col")}>
          <IconButton aria-label={logo ? "Replace logo" : "Upload logo"} className={clsx(cx(createSlots.logo), lcx(launchSlots.logo))} data-f="logo" disabled={form.state.saveConflict} onClick={() => file.current?.click()} variant="ghost">
            <CoinMark draft={{ name: "" }} logo={logo} size="s112" />
            <span aria-hidden="true" className={cx("cr-logo-badge")}><UploadIcon /></span>
          </IconButton>
          <FileField accept="image/png,image/jpeg,image/webp,image/gif" disabled={form.state.saveConflict} hidden onChange={pick} ref={file} />
          <span aria-hidden="true" className={cx("cr-logo-title")}>{logo ? "Replace logo" : "Upload logo"}</span>
          <span className={cx("cr-logo-note")}>{LOGO_GUIDE}</span>
          <CrErr message={shown(form, "logo")} path="logo" />
        </div>
        <div className={cx("cr-ident-fields")}>
          <CrField error={<CrErr message={shown(form, "name")} path="name" />} htmlFor={`${ids}-name`} label="Name">
            <Field form={form} id={`${ids}-name`} label="Name" maxLength={64} path="name" placeholder="e.g. Pip" type="text" />
          </CrField>
          <CrField error={<CrErr message={shown(form, "symbol")} path="symbol" />} htmlFor={`${ids}-sym`} label="Ticker">
            <Field form={form} id={`${ids}-sym`} label="Ticker" maxLength={32} path="symbol" placeholder="e.g. PIP" pre="$" type="sym" />
          </CrField>
        </div>
      </div>
      {/* MA-5/TS-1: the count shows only near the limit, and the box is two lines on phones, so Advanced clears the sticky Continue at 390 x 844. */}
      <CrField error={<CrErr message={descriptionError} path="description" />} help={draft.description.length >= DESCRIPTION_COUNT_FROM ? `${fieldNumber(draft.description.length)} / ${fieldNumber(LAUNCH_DESCRIPTION_MAX)}` : undefined} htmlFor={`${ids}-desc`} label="Description">
        <TextArea
          aria-describedby={descriptionError ? "cr-error-description" : undefined}
          aria-invalid={descriptionError !== "" || undefined}
          className={lcx(launchSlots.description)}
          data-f="description"
          id={`${ids}-desc`}
          maxLength={LAUNCH_DESCRIPTION_MAX}
          onBlur={() => launchStore.touch("description")}
          onChange={(event) => edit({ description: event.currentTarget.value })}
          rows={2}
          value={draft.description}
        />
      </CrField>
      {/* MA-5: the rarely changed supply settings fold into Advanced, so the card and Continue fit one phone screen. */}
      <div className={cx("cr-disclosure-group")}>
        <DisclosureButton aria-controls={`${ids}-advanced`} aria-expanded={open} className={cx(createSlots.disclosure)} onClick={() => setAdvanced(!open)}>
          <span>Advanced <span className={cx("cr-disclosure-note")}>· {draft.burnable ? "burn only" : "fixed supply"} · {draft.decimals} decimals · sell burn {pct(draft.sell_burn_bps)}</span></span>
        </DisclosureButton>
        <Collapse id={`${ids}-advanced`} open={open}>
          <div className={cx("cr-collapse-body cr-grid")}>
            <CrField help="Fixed for every launch." label="Total supply">
              <span className={lcx("lc-static")}>1,000,000,000 <span>{draft.symbol || "tokens"}</span></span>
            </CrField>
            <CrField help={draft.burnable ? "Unsold curve tokens are burned at graduation." : "Unsold curve tokens are locked forever at graduation."} label="After launch">
              <CrSeg label="Supply after launch" onChange={(burnable) => edit({ burnable })} options={[[false, "Fixed"], [true, "Burn only"]]} value={draft.burnable} />
            </CrField>
            <CrField error={<CrErr message={shown(form, "decimals")} path="decimals" />} label="Decimals">
              <CrSeg label="Token decimals" onChange={(decimals) => edit({ decimals })} options={form.rules.meme_decimals.map((decimals) => [decimals, String(decimals)] as const)} value={draft.decimals} />
            </CrField>
            <CrField error={<CrErr message={shown(form, "sell_burn_bps")} path="sell_burn_bps" />} help="Burned from every sell on the curve. Up to 50%." htmlFor={`${ids}-burn`} label="Sell burn">
              <Field form={form} id={`${ids}-burn`} label="Sell burn" path="sell_burn_bps" suf="%" type="pct" />
            </CrField>
          </div>
        </Collapse>
      </div>
    </Card>
    <div className={cx("cr-actions cr-sticky-action")}>
      <KitButton loading={form.state.phase === "loading"} loadingLabel="Loading your draft" onClick={() => goToLaunchStep("curve")} variant="primary">Continue to curve</KitButton>
    </div>
    </>
  );
}

// ---------- Curve ----------

export function RecipientRows({ form, list, label, add, color }: Readonly<{ form: Form; list: ListKey; label: string; add?: string; color: string }>) {
  const rows = form.state.draft[list];
  const limit = list === "recipients" ? launchRecipientLimit(form.state.draft, form.rules) : LAUNCH_MAX_RECIPIENTS;
  const rowKeys = useRowKeys(rows.length);
  const keyedRows = rows.map((row, index) => ({ row, rowKey: rowKeys.keys[index] }));
  const remove = (index: number) => {
    rowKeys.drop(index);
    launchStore.edit((draft) => ({ ...draft, [list]: draft[list].filter((_, at) => at !== index) }));
  };
  const append = () => launchStore.edit((draft) => ({ ...draft, [list]: [...draft[list], { label: "", address: "", bps: 0 }] }));
  return (
    <div className={clsx(cx("cr-recs"), lcx("lc-recs"))}>
      {rows.length > 0 ? <div aria-hidden="true" className={cx("cr-columns cr-tile-label")}><span /><span>Name</span><span>Wallet</span><span>Share</span><span /></div> : null}
      {keyedRows.map(({ row, rowKey }, index) => (
        <div className={cx("cr-rec-group")} key={rowKey}>
          <div className={cx("cr-rec")} data-rec={`${list}.${index}`}>
            <span aria-hidden="true" className={cx("dot cr-color")} data-cr-color={color} />
            <Field form={form} label={`${label}: name`} maxLength={40} path={`${list}.${index}.label`} placeholder="Name" size="md" type="text" />
            <Field className="cr-addr" form={form} label={`${label}: ${walletLabel(row.label || "recipient")}`} path={`${list}.${index}.address`} size="md" type="addr" />
            <Field className="cr-pct" form={form} label={`${label}: ${row.label || "recipient"} share`} path={`${list}.${index}.bps`} size="md" suf="%" type="pct" />
            <IconButton aria-label={`Remove ${row.label || "recipient"}`} className={cx(createSlots.close)} onClick={() => remove(index)}><CloseIcon strokeWidth="2" /></IconButton>
          </div>
          <CrErr message={shown(form, `${list}.${index}.address`) ? "" : shown(form, `${list}.${index}.bps`)} path={`${list}.${index}.bps`} />
        </div>
      ))}
      {add && <div className={cx("cr-add")}>
        <KitButton disabled={rows.length >= limit || (list === "recipients" && launchSplit(form.state.draft, form.rules).unallocated_bps === 0)} onClick={append} size="sm">{add}</KitButton>
        <span>Up to {limit}</span>
      </div>}
    </div>
  );
}

/**
 * The curve's raise coin: one dropdown (the presale's `cr-quote` button) whose
 * menu lists every coin the deployed launchpad admits, each with its mark,
 * ticker and name, the chosen one checked. A row of seven segments would not
 * fit, and a tab row offers at most three choices.
 */
function QuoteChoice({ form }: Readonly<{ form: Form }>) {
  const { draft } = form.state;
  const chosen = quoteLabel(draft.quote_type);
  return (
    <CrField error={<CrErr message={shown(form, "quote_type")} path="quote_type" />} label="Raise in">
      <BlastMenu
        className={lcx(launchSlots.quoteMenu)}
        label="Raise in"
        placement={() => ({ side: "bottom", align: "start", sideOffset: 6, avoid: "flip", originX: "1.5rem" })}
        trigger={
          <BlastMenuTrigger
            aria-label={`Raise in ${chosen}. Change`}
            className={cx(createSlots.quote)}
            data-f="quote_type"
            disabled={form.rules.quotes.length < 2}
            render={<DisclosureButton><QuoteMark size={24} symbol={chosen} />{chosen}</DisclosureButton>}
          />
        }
      >
        <BlastMenuRadioGroup onValueChange={(quote_type: string) => switchLaunchQuote(quote_type, form.rules)} value={draft.quote_type}>
          {form.rules.quotes.map((quote) => (
            <BlastMenuRadioItem closeOnClick className={lcx(launchSlots.quoteOption)} key={quote} label={quoteLabel(quote)} value={quote}>
              <QuoteMark size={28} symbol={quoteLabel(quote)} />
              <span className={lcx("lc-quote-name")}>
                <b>{quoteLabel(quote)}</b>
                <span>{createQuoteOf(quote)?.name ?? ""}</span>
              </span>
              {quote === draft.quote_type ? <CheckIcon strong /> : null}
            </BlastMenuRadioItem>
          ))}
        </BlastMenuRadioGroup>
      </BlastMenu>
    </CrField>
  );
}

/**
 * Where the two amounts above came from. They are set once and then fixed for
 * the coin's whole life, so they are taken from the middle of the raise coin's
 * price over a day, not the price now, which one trade moves; the rest of the
 * page ticks live, so the card says so in passing rather than leaving the
 * creator to guess.
 *
 * The other state is a coin whose day of prices is too thin to take a middle
 * from: it suggests nothing and says so, plainly and without alarm. **It is
 * not an error and not a warning** — a creator who sets these two numbers
 * themselves has done nothing wrong, and their figures launch exactly as a
 * suggested pair would. Nothing about a price can stop a launch (Jose,
 * 2026-12-13), so this line never asks them to wait or to pick another coin.
 *
 * It claims only a fill this page made this session (`suggestedQuote`), never
 * a number the creator typed: a draft read resets `amountsTyped`, so a saved
 * draft reloaded would otherwise have the card present the creator's own
 * figures back to them as its own suggestion, on a launch already in flight.
 */
function CurveAmountsNote({ form, unit }: Readonly<{ form: Form; unit: string }>) {
  const { draft, suggestedQuote } = form.state;
  // Only a fill this page made, for the coin on screen. A saved draft coming back carries the creator's
  // own figures, and claiming those as a suggestion is worse than saying nothing.
  const line = amountsUnpriced(form.state)
    ? <>No {unit} price to suggest these from — set them yourself.</>
    : suggestedQuote === draft.quote_type ? <>Suggested from {unit}’s median price over the last day.</> : null;
  // The row is always rendered, so the figures below do not move when the amounts fill or the creator
  // types over them. Its height is reserved in CSS rather than by a blank character.
  return <p className={clsx(cx("cr-detail"), lcx("lc-amounts-note"))}>{line}</p>;
}

function TokenSplit({ form }: Readonly<{ form: Form }>) {
  const ids = useId();
  const { draft } = form.state;
  const split = launchSplit(draft, form.rules);
  const figures = launchFigures(draft, form.rules);
  const unsold = draft.burnable ? "Unsold, burned at graduation" : "Unsold, locked forever at graduation";
  const [sold, unsoldShade, pool, recipients, unused, blast] = splitShades([split.sold_bps, split.unsold_bps, split.pool_bps, split.allocated_bps, split.unallocated_bps, split.protocol_bps]) as readonly string[];
  const controls = [
    { path: "curve_bps", label: "On the curve", help: `Unsold curve tokens are ${draft.burnable ? "burned" : "locked forever"} at graduation.` },
    { path: "pool_bps", label: "In the liquidity pool", help: "Sets the pool’s opening price." },
  ] as const;
  const fold = useSectionFold(form, "split");
  const recipientCount = draft.recipients.length;
  return (
    <Card aside={`1,000,000,000 ${draft.symbol || "tokens"}`} fold={fold} id="split" title="Token split" value={`Curve ${pct(split.curve_bps)}, pool ${pct(split.pool_bps)}${recipientCount ? `, +${recipientCount}` : ""}`}>
      <div className={cx("cr-grid")}>
        {controls.map(({ path, label, help }) => (
          <CrField error={<CrErr message={shown(form, path)} path={path} />} help={help} htmlFor={`${ids}-${path}`} key={path} label={label}>
            <Field form={form} id={`${ids}-${path}`} label={`${label}: exact share of supply`} path={path} suf="%" type="pct" />
          </CrField>
        ))}
      </div>
      <div className={lcx("lc-token-bar")}><SplitSummary bps={split.curve_bps + split.pool_bps + split.allocated_bps + split.protocol_bps + split.unallocated_bps} parts={[[split.sold_bps, sold!, "Sold"], [split.unsold_bps, unsoldShade!, unsold], [split.pool_bps, pool!, "Liquidity pool"], [split.allocated_bps, recipients!, "Recipients"], [split.unallocated_bps, unused!, "Unused, locked forever at graduation"], [split.protocol_bps, blast!, "Blast"]]} /></div>
      <div className={cx("cr-tiles")}>
        {figures && !(poolOpensAtGraduation(figures.pool, figures.terminal) && poolOpensAtGraduation(figures.poolAtCurveSupply, figures.terminal)) ? <Tile color={pool!} label="Pool opening" value={<Figure text={`${compact(figures.pool)}\u00a0${quoteLabel(draft.quote_type)}`} />} sub={<>FDV · {poolPriceDifference(figures.poolAtCurveSupply, figures.terminal)}</>} /> : null}
        <Tile color={unused!} label="Unused" value={<Figure text={pct(split.unallocated_bps)} />} sub="Locked forever at graduation" />
        <Tile color={blast!} label="Blast" locked sub="Paid at graduation" value={<Locked text={pct(split.protocol_bps)} />} />
      </div>
      <CrField help="Taken from the unused share." label="Recipients (optional)">
        <CrErr message={shown(form, "recipients")} path="recipients" />
        <RecipientRows add="Add recipient" color={recipients!} form={form} label="Token split" list="recipients" />
      </CrField>
    </Card>
  );
}

function creatorRecipientInput(form: Form, xAvailable: boolean) {
  const { draft } = form.state;
  const recipient = launchCreatorFeeRecipient(draft);
  const path = draft.creator_x_handle === undefined ? "creator_fee_recipient" : "creator_x_handle";
  const value = draft.creator_fee_recipient ?? (recipient.kind === "x" ? `@${recipient.handle}` : draft.creator_x_handle ?? "");
  // Availability and the last lookup can go stale. Only the publish endpoint can confirm either.
  const missing = recipient.kind === "x" && recipient.handle === form.state.missingCreatorX;
  const error = missing ? `X account @${recipient.handle} not found.` : shown(form, path);
  const label = xAvailable || recipient.kind === "x" ? "Sui address or X @handle" : "Sui address";
  const hint = recipient.kind === "account" ? "Your Blast account" : "Your wallet";
  const help = recipient.kind === "x" || recipient.kind === "address"
    ? "Includes coin editing rights."
    : !xAvailable && !form.state.publishing ? "X accounts are currently unavailable." : null;
  return { path, value, error, label, hint, help: error ? null : help };
}

export function CreatorRecipientField({ form, xAvailable, segmented = false }: Readonly<{ form: Form; xAvailable: boolean; segmented?: boolean }>) {
  const id = useId();
  const { path, value, error, label, hint, help } = creatorRecipientInput(form, xAvailable);

  function edit(value: string | number) {
    const input = String(value);
    // Keep an oversized paste invalid instead of clipping it to a valid destination.
    const draftInput = input.length > LAUNCH_CREATOR_RECIPIENT_MAX
      ? `${input.slice(0, LAUNCH_CREATOR_RECIPIENT_MAX - 1)}…`
      : input;
    launchStore.edit((draft) => {
      const edited = { ...draft, creator_fee_recipient: draftInput };
      delete edited.creator_x_handle;
      return edited;
    });
  }
  if (segmented) return <CreatorDestination form={form} xAvailable={xAvailable} edit={edit} />;
  return (
    <CrField error={<CrErr message={error} path={path} />} help={help} helpId={`${id}-help`} htmlFor={id} label={label}>
      <CrIn bad={Boolean(error)} describedBy={help ? `${id}-help` : undefined} id={id} label={label}
        onLeave={launchStore.touch} onValue={edit}
        path={path} placeholder={hint} size="lg" type="text" value={value} />
    </CrField>
  );
}

function CreatorDestination({ form, xAvailable, edit }: Readonly<{ form: Form; xAvailable: boolean; edit: (value: string) => void }>) {
  const id = useId();
  const { path, value, error, hint, help } = creatorRecipientInput(form, xAvailable);
  const isX = value.trimStart().startsWith("@");
  const previous = useRef<{ wallet: string | undefined; x: string }>({ wallet: "", x: "@" });
  const recipient = launchCreatorFeeRecipient(form.state.draft);
  const wallet = recipient.kind === "publishing_wallet" ? form.state.selfAddress : null;

  function changeDestination(raw: string | number) {
    const input = String(raw);
    if (isX) return edit("@" + input.replace(/^@+/, ""));
    if (input.trimStart().startsWith("@")) {
      if (!xAvailable) return;
      previous.current.wallet = form.state.draft.creator_fee_recipient;
      return edit(input.trimStart());
    }
    edit(input);
  }
  return (
    <>
      <CrSeg label="Creator" value={isX ? "x" : "wallet"}
        options={[["wallet", "Wallet"], ["x", "X account"]]}
        disabled={(mode) => mode === "x" && !xAvailable}
        onChange={(mode) => {
          if (isX === (mode === "x")) return;
          if (isX) previous.current.x = value;
          else previous.current.wallet = form.state.draft.creator_fee_recipient;
          const next = mode === "x" ? previous.current.x : previous.current.wallet;
          if (next !== undefined) edit(next);
          else launchStore.edit(draft => {
            // No destination on a legacy draft means Blast account, not the publishing wallet.
            const restored = { ...draft };
            delete restored.creator_fee_recipient;
            delete restored.creator_x_handle;
            return restored;
          });
        }} />
      <CrField error={<CrErr message={error} path={path} />} help={help ?? "Can claim creator fees and edit coin metadata."}
        helpId={id + "-help"} htmlFor={id} label={isX ? "Creator X handle" : "Creator wallet"}>
        <CrIn bad={Boolean(error)} describedBy={id + "-help"} id={id} label={isX ? "Creator X handle" : "Creator wallet"}
          onLeave={launchStore.touch} onValue={changeDestination}
          path={path} placeholder={isX ? "handle" : wallet ?? hint} pre={isX ? "@" : undefined} size="lg" type="text" value={isX ? value.trimStart().slice(1) : value} />
      </CrField>
    </>
  );
}

export function CurveStep({ form, creatorXAvailable = false }: Readonly<{ form: Form; creatorXAvailable?: boolean }>) {
  const ids = useId();
  const { draft } = form.state;
  const { rules } = form;
  const figures = launchFigures(draft, rules);
  const figureList = useRef<HTMLDListElement>(null);
  useFeedbackReveal(draft.quote_type, figureList);
  const unit = quoteLabel(draft.quote_type);
  const tiers = launchVenueTiers(rules, draft.venue, draft.quote_type);
  const feeTotal = launchFeeTotalBps(draft);
  const [raisePool, raiseBlast] = splitShades([poolQuoteBps(rules), rules.protocol_quote_bps]) as readonly string[];
  const [you, holders, autoLp, burn, feeRecipients] = splitShades([draft.creator_fee_bps, draft.holders_fee_bps, draft.auto_lp_fee_bps, draft.burn_fee_bps, sumBps(draft.fee_recipients)]) as readonly string[];
  const venueHelp = (venue: LaunchVenue) => launchVenueTiers(rules, venue, draft.quote_type).length > 0;
  // The Curve card stays open; the rest fold into rows that show their values, and a shown error opens its row.
  const poolFold = useSectionFold(form, "pool");
  const tradingFold = useSectionFold(form);
  const raiseFold = useSectionFold(form);
  const feesFold = useSectionFold(form, "fees");
  const creatorRecipient = creatorRecipientLabel(draft);
  const creator = creatorRecipient ?? "You";
  const creatorGets = creatorRecipient ? `${creatorRecipient} gets` : "You get";
  return (
    <>
      <Card id="curve" title="Curve">
        <QuoteChoice form={form} />
        <div className={clsx(cx("cr-grid"), lcx("lc-curve-grid"))}>
          <CrField error={<CrErr message={shown(form, "virtual_quote")} path="virtual_quote" />} help="Virtual, never paid in." htmlFor={`${ids}-v`} label="Starting liquidity">
            <Field form={form} id={`${ids}-v`} label="Starting liquidity" path="virtual_quote" suf={unit} type="money" />
          </CrField>
          <CrField error={<CrErr message={shown(form, "graduation_target")} path="graduation_target" />} htmlFor={`${ids}-t`} label="Raise target">
            <Field form={form} id={`${ids}-t`} label="Raise target" path="graduation_target" suf={unit} type="money" />
          </CrField>
        </div>
        <CurveAmountsNote form={form} unit={unit} />
        {/* Held in place while amounts are empty, so filling them or switching coin moves nothing. The
            note above reserves its own row for the same reason. */}
        <dl ref={figureList} className={lcx("lc-figures")}>
          <div><dt>Starts at</dt><dd>{figures ? `${compact(figures.opening)}\u00a0${unit}` : NO_VALUE}</dd><dd>FDV</dd></div>
          <div><dt>Graduates at</dt><dd>{figures ? `${compact(figures.terminal)}\u00a0${unit}` : NO_VALUE}</dd><dd>FDV</dd></div>
        </dl>
      </Card>

      <FoldList>
        <Card fold={poolFold} id="pool" title="Pool" value={`${venueName(draft.venue)}, ${ppmPct(draft.pool_fee)} fee`}>
          <div className={cx("cr-grid")}>
            <CrField error={<CrErr message={shown(form, "venue")} path="venue" />} label="Venue">
              <CrSeg
                disabled={(venue) => !venueHelp(venue)}
                label="Pool venue"
                onChange={(venue) => {
                  const fees = launchVenueTiers(rules, venue, draft.quote_type);
                  edit({ venue, pool_fee: fees.some(([, fee]) => fee === draft.pool_fee) ? draft.pool_fee : fees.at(-1)?.[1] ?? draft.pool_fee });
                }}
                options={LAUNCH_VENUES.map((venue) => [venue, <DexIdentity key={venue} venue={venue} />] as const)}
                value={draft.venue}
              />
            </CrField>
            <CrField error={<CrErr message={shown(form, "pool_fee")} path="pool_fee" />} help={tiers.length === 0 ? "No pool fee is available for this coin here." : `Only fees the venue offers for ${unit}.`} htmlFor={`${ids}-fee`} label="Pool fee">
              <SelectField data-f="pool_fee" disabled={tiers.length === 0} id={`${ids}-fee`} onChange={(event) => edit({ pool_fee: Number(event.currentTarget.value) })} size="lg" value={draft.pool_fee}>
                {!tiers.some(([, fee]) => fee === draft.pool_fee) ? <option disabled value={draft.pool_fee}>{ppmPct(draft.pool_fee)} (unavailable)</option> : null}
                {tiers.map(([, fee]) => <option key={fee} value={fee}>{ppmPct(fee)}</option>)}
              </SelectField>
            </CrField>
          </div>
        </Card>

        <Card fold={tradingFold} id="trading" title="Curve trading fees" value={`${creatorGets} ${pct(10_000 - rules.protocol_fee_share_bps)}`}>
          <p className={cx("cr-detail")}>Fee {pct(rules.quote_fee_bps)} of {unit} + {pct(rules.meme_fee_bps)} of {draft.symbol || "the token"} · Blast {pct(rules.protocol_fee_share_bps)} · Collect in Portfolio → Rewards</p>
        </Card>

        <TokenSplit form={form} />

        <Card aside={`${launchAmount(draft.graduation_target)} ${unit} target`} fold={raiseFold} id="raise" title="Raise split" value={`Pool ${pct(poolQuoteBps(rules))}, Blast ${pct(rules.protocol_quote_bps)}`}>
          <SplitSummary bps={10_000} parts={[[poolQuoteBps(rules), raisePool!, "Liquidity pool"], [rules.protocol_quote_bps, raiseBlast!, "Blast"]]} />
          <div className={cx("cr-tiles")}>
            <Tile color={raisePool!} label="Liquidity pool" locked sub={figures ? `${compact(figures.poolQuote)} ${unit}, paired with ${compact(figures.poolTokens)} ${draft.symbol || "tokens"}` : undefined} value={<Figure text={pct(poolQuoteBps(rules))} />} />
            <Tile color={raiseBlast!} label="Blast" locked sub="Paid at graduation" value={<Locked text={pct(rules.protocol_quote_bps)} />} />
          </div>
        </Card>

        <Card aside="After graduation, forever" fold={feesFold} id="fees" title="Pool fees" value={`${creator} ${pct(draft.creator_fee_bps)}, holders ${pct(draft.holders_fee_bps)}`}>
          <p className={lcx("lc-blast-first")}>Blast takes {pct(rules.pool_fee_quote_bps)} of {unit} fees and {pct(rules.pool_fee_meme_bps)} of {draft.symbol || "token"} fees first.</p>
          <CreatorRecipientField form={form} xAvailable={creatorXAvailable} />
          <SplitSummary bps={feeTotal} parts={[[draft.creator_fee_bps, you!, creator], [draft.holders_fee_bps, holders!, "Holders"], [draft.auto_lp_fee_bps, autoLp!, "Auto-LP"], [draft.burn_fee_bps, burn!, "Buyback & burn"], [sumBps(draft.fee_recipients), feeRecipients!, "Recipients"]]} />
          <div className={clsx(cx("cr-tiles"), lcx("lc-tiles4"))}>
            <Tile color={you!} label={creator} sub="Collect in Portfolio → Rewards" value={<Field className="cr-pct" form={form} label={creatorRecipient ? "Creator’s share of pool fees" : "Your share of pool fees"} path="creator_fee_bps" size="md" suf="%" type="pct" />} />
            <Tile color={holders!} label="Holders" sub="Daily rewards to holders" value={<Field className="cr-pct" form={form} label="Holders' share of pool fees" path="holders_fee_bps" size="md" suf="%" type="pct" />} />
            <Tile color={autoLp!} label="Auto-LP" sub="Added back to the pool" value={<Field className="cr-pct" form={form} label="Auto-LP share of pool fees" path="auto_lp_fee_bps" size="md" suf="%" type="pct" />} />
            <Tile color={burn!} label="Buyback & burn" sub={`${draft.symbol || "Token"} fees burned; ${unit} fees buy ${draft.symbol || "it"} back to burn`} value={<Field className="cr-pct" form={form} label="Buyback and burn share of pool fees" path="burn_fee_bps" size="md" suf="%" type="pct" />} />
          </div>
          <CrErr message={shown(form, "fee_total")} path="fee_total" />
          <RecipientRows add="Add fee recipient" color={feeRecipients!} form={form} label="Pool fees" list="fee_recipients" />
        </Card>
      </FoldList>

      <div className={cx("cr-actions cr-sticky-action")}>
        <KitButton onClick={() => goToLaunchStep("coin")} variant="default">Back</KitButton>
        <KitButton onClick={() => goToLaunchStep("details")} variant="primary">Continue to details</KitButton>
      </div>
    </>
  );
}

// ---------- Details ----------

export function DetailsStep({ form, onCover, onCoverRemove }: Readonly<{ form: Form; onCover: (file: File) => void; onCoverRemove: () => void }>) {
  const phone = usePhoneLayout();
  const ids = useId();
  const cover = form.state.coverPreview ?? form.state.cover?.url ?? null;
  const file = useRef<HTMLInputElement>(null);
  const [linksOpen, setLinksOpen] = useState(false);
  const showLinks = linksOpen || ["site", "x_handle", "telegram", "docs_url", "audit_url"].some((path) => shown(form, path));
  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (picked) onCover(picked);
  };
  return (
    <>
    <Card id="details" title="Details">
      <CrField label="Cover">
        <div className={cx("cr-cover-head")}>
          <KitButton aria-label={cover ? "Replace cover image" : "Upload cover image"} disabled={form.state.saveConflict} onClick={() => file.current?.click()} size="sm">{cover ? "Replace" : "Upload"}</KitButton>
          {cover ? <KitButton disabled={form.state.saveConflict} onClick={onCoverRemove} size="sm">Remove</KitButton> : null}
        </div>
        <FileField accept="image/png,image/jpeg,image/webp" disabled={form.state.saveConflict} hidden onChange={pick} ref={file} />
        {phone ? <PhoneCoverGuide /> : null}
        <div className={cx("cr-cover-frame", cover && "has-cover")}>
          {/* eslint-disable-next-line @next/next/no-img-element -- the uploaded cover, any https host */}
          {cover ? <img alt="Uploaded cover preview" height={512} src={cover} width={1_536} /> : null}
          <span aria-hidden="true" className={cx("cr-safe")} /><span className={cx("cr-safe-label")}>Centre safe area</span>
        </div>
        {!phone ? <span className={cx("cr-help")}><b>3072 × 1024 px</b> (3:1), at least 1536 × 512 · JPG, PNG or WebP, up to {Math.round(SALE_COVER_MAX_BYTES / 1_000_000)} MB. Keep logos inside the centre safe area.</span> : null}
      </CrField>
      <CrField error={<CrErr message={shown(form, "tagline")} path="tagline" />} help={<span className={lcx("lc-help-row")}><span>Shown on cards and the coin page</span><span>{form.state.draft.tagline.length} / 80</span></span>} htmlFor={`${ids}-tag`} label="Short description">
        <TextArea aria-describedby={shown(form, "tagline") ? "cr-error-tagline" : undefined} aria-invalid={shown(form, "tagline") !== "" || undefined} data-f="tagline" id={`${ids}-tag`} maxLength={80} onBlur={() => launchStore.touch("tagline")} onChange={(event) => edit({ tagline: event.currentTarget.value })} placeholder="e.g. The smallest seed on Sui." rows={2} value={form.state.draft.tagline} />
      </CrField>
      <div className={cx("cr-disclosure-group")}>
      <DisclosureButton aria-controls={`${ids}-links`} aria-expanded={showLinks} className={cx(createSlots.disclosure)} onClick={() => setLinksOpen(!showLinks)}>Links</DisclosureButton>
      <Collapse id={`${ids}-links`} open={showLinks}>
      <div className={cx("cr-collapse-body cr-grid")}>
        <CrField error={<CrErr message={shown(form, "site")} path="site" />} htmlFor={`${ids}-site`} label="Website">
          <Field form={form} id={`${ids}-site`} label="Website" path="site" placeholder="pip.fun" type="text" />
        </CrField>
        <CrField error={<CrErr message={shown(form, "x_handle")} path="x_handle" />} htmlFor={`${ids}-x`} label="X">
          <Field form={form} id={`${ids}-x`} label="X handle" normalize={bareXHandle} path="x_handle" placeholder="handle" pre="@" type="text" />
        </CrField>
        <CrField error={<CrErr message={shown(form, "telegram")} path="telegram" />} htmlFor={`${ids}-tg`} label="Telegram">
          <Field form={form} id={`${ids}-tg`} label="Telegram" normalize={bareTelegram} path="telegram" pre="t.me/" type="text" />
        </CrField>
        <CrField error={<CrErr message={shown(form, "docs_url")} path="docs_url" />} htmlFor={`${ids}-docs`} label="Docs">
          <Field form={form} id={`${ids}-docs`} label="Docs" path="docs_url" type="text" />
        </CrField>
        <CrField className={lcx("lc-wide")} error={<CrErr message={shown(form, "audit_url")} path="audit_url" />} htmlFor={`${ids}-audit`} label="Audit report">
          <Field form={form} id={`${ids}-audit`} label="Audit report" path="audit_url" placeholder="Link to the PDF or page" type="text" />
        </CrField>
      </div>
      </Collapse>
      </div>
    </Card>
    <div className={cx("cr-actions cr-sticky-action")}>
      <KitButton onClick={() => goToLaunchStep("curve" )} variant="default">Back</KitButton>
      <KitButton onClick={() => reviewLaunch(form.issues)} variant="primary">Continue to review</KitButton>
    </div>
    </>
  );
}

export type { Form as LaunchForm };
export { Card as LaunchCard, Field as LaunchField };
