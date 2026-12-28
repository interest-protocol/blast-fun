"use client";

import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import { FactRows } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { LOGO_GUIDE } from "#web/components/social/create/create-field-model.ts";

import { quoteDisplaySymbol } from "./quote-coins";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { FileField, SelectField, TextArea, TextField } from "#web/components/blast-ui/TextField.tsx";
import { bluefinTierSupported } from "@blast/core/modules/social/create/bluefin-options.ts";
import { cetusTiersForQuote } from "@blast/core/modules/social/create/cetus-options.ts";
import { cetusPaused } from "#web/lib/cetus-paused.ts";

import { useFeedbackReveal } from "#web/components/blast-ui/feedback-motion.ts";
import { SmoothHeight, useStateReveal } from "#web/components/blast-ui/kit/form-motion.tsx";

import { focusNextFrame } from "#web/lib/deferred-focus.ts";
import { useEffect, useId, useMemo, useRef, type ChangeEvent, type ReactNode } from "react";

import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { useRowKeys } from "#web/components/ui-libraries/use-row-keys.ts";
import { AllocationDonut, AllocationDot, type AllocationTone } from "#web/components/blast-ui/blocks/coin/AllocationDonut.tsx";
import { Collapse } from "#web/components/blast-ui/Collapse.tsx";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { VESTING_UNIT_LABEL } from "@blast/core/web/contracts/vesting.ts";
import { pctText } from "@blast/core/lib/format.ts";
import { ppmPct, shortAddress, usd, utc } from "@blast/core/web/format.ts";
import { CREATE_TAGLINE_MAX, CREATE_DECIMALS, CREATE_LIFT_HOURS, CREATE_LP_DAYS, CREATE_MAX_FEE_RECIPIENTS, CREATE_MAX_RECIPIENTS, CREATE_MAX_WALLETS, CREATE_START_MAX_AHEAD_MS, createMaxSupply, type CreateBuyerVesting, type CreateDraft, type CreateFeeRecipient, type CreateIssue, type CreateRecipient } from "@blast/core/web/contracts/create.ts";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { allowlistFitsQuote, capacityAgainst, draftQuote, draftTerms, emptyFeeRecipient, emptyRecipient, liftSlots, sumBps, venueTiers } from "@blast/core/modules/social/create/model.ts";
import { presaleTargetDecimals } from "@blast/core/modules/social/create/minimum-raise.ts";
import { bareTelegram, bareXHandle } from "@blast/core/modules/social/sales/validate.ts";

import { dayCount, presaleFeeRow } from "./create-review-rows.tsx";
import { allowlistForChecks, createStore, selectedRaiseQuoteUsd, shownPresaleFee, type CreateState } from "./create-store";
import { CheckIcon, CloseIcon, LockIcon, UploadIcon } from "#web/components/blast-ui/Icons.tsx";
import { cx, createSlots } from "./cx";
import { CoinAmount, CoinUnit, RaiseAmount, RaiseUnit } from "./amounts.tsx";
import { feePortions, raisePortions, tokenPortions } from "./create-splits.ts";
import { AllocationStep, CoinMark, CrErr, CrField, CrIn, CrMessage, CrSeg, CrSwitch, CrTotal, EitherText, FoldList, FoldSection, OneOf, useFold, type Fold } from "./fields";
import { liftsFromStart, parseStartField, saleDayOptions, startFieldText, vestingUnitOptions, walletLabel, type FieldType } from "./create-field-model";
import { QuoteMark } from "./QuoteMark";
import { availablePickerQuotes, quoteRowHelp, quoteUnavailableReason, venueAvailable } from "./quote-coins";
import { goToStep, review } from "./create-navigation";

import { BannerField } from "./BannerField";
import { AllowlistCard, type AllowlistActions } from "./AllowlistCard";
import { PresaleMarketCaps } from "./PresaleMarketCaps.tsx";
import { Readiness } from "./Readiness";

const DAY = 86_400_000;
const LIFT_LABELS: Readonly<Record<number, string>> = { 1: "Last hour", 6: "Last 6 hours", 24: "Last day" };

type Form = Readonly<{
  state: CreateState;
  issues: readonly CreateIssue[];
  /** The error a field shows now: after it was left once, or after Review was pressed. */
  shown: (path: string) => string;
}>;

/** Sets the value at a dotted path of the draft (`token_recipients.0.address`). */
function setPath(draft: CreateDraft, path: string, value: unknown): CreateDraft {
  const [head, index, field] = path.split(".");
  if (index === undefined) return { ...draft, [head!]: value } as CreateDraft;
  if (head === "buyer_vesting") return { ...draft, buyer_vesting: { ...draft.buyer_vesting, [index]: value } } as CreateDraft;
  const list = [...(draft[head as keyof CreateDraft] as readonly Record<string, unknown>[])];
  list[Number(index)] = { ...list[Number(index)], [field!]: value };
  return { ...draft, [head!]: list } as CreateDraft;
}

function valueAt(draft: CreateDraft, path: string): string | number {
  const [head, index, field] = path.split(".");
  if (index === undefined) return draft[head as keyof CreateDraft] as string | number;
  if (head === "buyer_vesting") return draft.buyer_vesting[index as keyof CreateBuyerVesting] as string | number;
  return (draft[head as keyof CreateDraft] as unknown as readonly Record<string, string | number>[])[Number(index)]![field!]!;
}

function Field(props: Readonly<{
  form: Form;
  path: string;
  type: FieldType;
  label: string;
  placeholder?: string;
  maxLength?: number;
  max?: number;
  precision?: number;
  pre?: ReactNode;
  suf?: ReactNode;
  className?: string;
  /** What a typed value is kept as (R3-25: a pasted X or Telegram link becomes the bare handle). */
  normalize?: (value: string) => string;
  /** The input's id, for a visible `<label htmlFor>` naming it. */
  id?: string;
  size?: "md" | "lg";
  describedBy?: string;
  /** What the line under an address says while the address is fine. */
  note?: ReactNode;
}>) {
  const { form, path, normalize } = props;
  const error = form.shown(path);
  return (
    <CrIn
      addressError={props.type === "addr" ? error : undefined}
      addressNote={props.note}
      bad={error !== ""}
      className={props.className}
      describedBy={props.describedBy}
      id={props.id}
      key={props.type === "addr" ? `${form.state.ownerId}:${form.state.draftId}` : undefined}
      label={props.label}
      max={props.max}
      maxLength={props.maxLength}
      onLeave={(leftPath) => createStore.touch(leftPath)}
      onValue={(value) => createStore.edit((draft) => setPath(draft, path, normalize && typeof value === "string" ? normalize(value) : value))}
      path={path}
      placeholder={props.placeholder}
      pre={props.pre}
      precision={props.precision}
      size={props.size ?? "lg"}
      suf={props.suf}
      type={props.type}
      value={valueAt(form.state.draft, path)}
    />
  );
}

const edit = (change: Partial<CreateDraft>) => createStore.edit((draft) => ({ ...draft, ...change }));

/** R3-42: the draft's coin symbol (`USDC`, `SUI`). */
const quoteSymbol = (draft: CreateDraft) => quoteDisplaySymbol(draftQuote(draft).symbol);

/** One card of a step (`.card`): its id is the old section link (`#cr-raise`), so links into the page still land. The step bar names the first; a second says its own name. */
function Card({ id, title, titled = false, children, className }: Readonly<{ id: string; title: string; titled?: boolean; children: ReactNode; className?: string }>) {
  return (
    <section aria-label={title} className={cx("card cr-card cr-g", className)} data-sec={id} id={`cr-${id}`} tabIndex={-1}>
      {titled ? <h2>{title}</h2> : null}
      {children}
    </section>
  );
}

/** A part with several settings of its own, as one row that shows its `value` and opens in place. `about` says in a line what the part decides. */
function FoldCard({ id, title, about, value, fold, children }: Readonly<{ id: string; title: string; about?: ReactNode; value: ReactNode; fold: Fold; children: ReactNode }>) {
  return (
    <FoldSection fold={fold} id={id} sectionId={`cr-${id}`} title={title} value={value}>
      {about ? <p className={cx("cr-detail")}>{about}</p> : null}
      {children}
    </FoldSection>
  );
}

/** A folded card's row: open while a field inside (named by its issue's section and path) shows an error or a fix lands in it. */
function useCardFold(form: Form, inside: (section: string, path: string) => boolean, initial = false): Fold {
  const flash = form.state.flash;
  const errors = form.issues.filter((issue) => inside(issue.section, issue.path) && form.shown(issue.path) !== "").map((issue) => issue.path).join(" ");
  return useFold(errors, flash && inside(flash.section, flash.path) ? flash.nonce : 0, initial);
}

const inBuyerVesting = (path: string) => path.startsWith("buyer_vesting");

/** ", +2" (two more recipients) after a folded split's shares, so the row stays one line; nothing without any. */
const recipientsNote = (count: number) => (count ? `, +${count}` : "");

// ---------- Token ----------

function TokenStep({ form, onLogo }: Readonly<{ form: Form; onLogo: (file: File) => void }>) {
  const { draft } = form.state;
  // Each visible label names its field by id.
  const ids = useId();
  const logo = form.state.logoPreview ?? form.state.logoUrl;
  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file) onLogo(file);
  };
  const fileInput = useRef<HTMLInputElement>(null);
  const symbolOk = draft.symbol !== "" && !form.issues.some((issue) => issue.path === "symbol");
  return (
    <>
    <Card className="cr-token" id="token" title="Coin">
      <div className={cx("cr-ident")}>
        <div className={cx("cr-logo-col")}>
          <ButtonBase aria-label={logo ? "Replace logo" : "Upload logo"} className={cx(createSlots.logo)} data-cr-upload="" onClick={() => fileInput.current?.click()}>
            <CoinMark draft={{ name: "" }} logo={logo} size="s112" />
            <span aria-hidden="true" className={cx("cr-logo-badge")}>
              <UploadIcon strokeWidth={2} />
            </span>
          </ButtonBase>
          <FileField accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={pick} ref={fileInput} />
          <span aria-hidden="true" className={cx("cr-logo-title")}>{logo ? "Replace logo" : "Upload logo"}</span>
          <span className={cx("cr-logo-note")}>{LOGO_GUIDE}</span>
        </div>
        <div className={cx("cr-ident-fields")}>
          <CrField error={<CrErr message={form.shown("name")} path="name" />} htmlFor={`${ids}-name`} label="Name">
            <Field form={form} id={`${ids}-name`} label="Name" maxLength={32} path="name" placeholder="e.g. Meridian" size="lg" type="text" />
          </CrField>
          <CrField error={<CrErr message={form.shown("symbol")} path="symbol" />} help={symbolOk && !form.shown("symbol") ? <span className={cx("cr-ok")}><CheckIcon strokeWidth={2.2} />Available</span> : undefined} htmlFor={`${ids}-sym`} label="Ticker">
            <Field form={form} id={`${ids}-sym`} label="Ticker" maxLength={10} path="symbol" placeholder="e.g. MRDN" pre="$" size="lg" type="sym" />
          </CrField>
        </div>
      </div>
      <div className={cx("cr-grid cr-grid-supply")}>
        <CrField error={<CrErr message={form.shown("supply")} path="supply" />} help="Minted once when you publish. No one can mint more." helpId={`${ids}-supply-help`} htmlFor={`${ids}-supply`} label="Total supply">
          <Field describedBy={`${ids}-supply-help`} form={form} id={`${ids}-supply`} label="Total supply" max={createMaxSupply(draft.decimals) * 10} path="supply" suf={<CoinUnit state={form.state} />} type="int" />
        </CrField>
        <CrField help={<EitherText on={draft.burnable} yes="Holders can burn theirs, so it can only go down." no="It never changes." />} label="After launch">
          <CrSeg label="Supply after launch" onChange={(burnable) => edit({ burnable })} options={[[false, "Fixed"], [true, "Burn only"]]} value={draft.burnable} />
        </CrField>
        <CrField error={<CrErr message={form.shown("decimals")} path="decimals" />} help="Most coins use 9." label="Decimals">
          <CrSeg label="Coin decimals" onChange={(decimals) => edit({ decimals })} options={CREATE_DECIMALS.map((decimals) => [decimals, String(decimals)] as const)} value={draft.decimals} />
        </CrField>
      </div>
    </Card>
    <div className={cx("cr-actions cr-sticky-action")} data-toast-clear="">
      <KitButton loading={form.state.phase === "loading"} loadingLabel="Loading your draft" onClick={() => goToStep("raise")} variant="primary">Continue to raise</KitButton>
    </div>
    </>
  );
}

// ---------- Details ----------

const LINK_PATHS = new Set(["site", "x_handle", "telegram", "docs_url", "audit_url"]);

/**
 * R3-25: the links (FEATURE-MAP-R3 §20): all optional, editable after
 * publishing, each checked in the gate's words. A pasted X or Telegram link,
 * or an `@`, is kept as the bare handle.
 */
function LinksField({ form }: Readonly<{ form: Form }>) {
  const ids = useId();
  const { draft } = form.state;
  const filled = [draft.site, draft.x_handle, draft.telegram, draft.docs_url, draft.audit_url].some((value) => value.trim());
  const fold = useCardFold(form, (_section, path) => LINK_PATHS.has(path), filled);
  const link = (path: string, label: string, input: ReactNode, className?: string) => (
    <CrField className={className} error={<CrErr message={form.shown(path)} path={path} />} htmlFor={`${ids}-${path}`} label={label}>
      {input}
    </CrField>
  );
  return (
    <FoldList>
      <FoldCard fold={fold} id="links" title="Links" value="Optional">
        <div className={cx("cr-grid")}>
          {link("site", "Website", <Field size="lg" form={form} id={`${ids}-site`} label="Website" maxLength={120} path="site" placeholder="meridian.finance" type="text" />)}
          {link("x_handle", "X", <Field size="lg" form={form} id={`${ids}-x_handle`} label="X handle" maxLength={120} normalize={bareXHandle} path="x_handle" placeholder="handle" pre="@" type="text" />)}
          {link("telegram", "Telegram", <Field size="lg" form={form} id={`${ids}-telegram`} label="Telegram" maxLength={120} normalize={bareTelegram} path="telegram" placeholder="meridianfx" pre="t.me/" type="text" />)}
          {link("docs_url", "Docs", <Field size="lg" form={form} id={`${ids}-docs_url`} label="Docs" maxLength={120} path="docs_url" placeholder="docs.meridian.finance" type="text" />)}
          {link("audit_url", "Audit report", <Field size="lg" form={form} id={`${ids}-audit_url`} label="Audit report" maxLength={160} path="audit_url" placeholder="Link to the PDF or page" type="text" />, "cr-span")}
        </div>
      </FoldCard>
    </FoldList>
  );
}

function DetailsStep({ form, onCover, onCoverRemove }: Readonly<{ form: Form; onCover?: (file: File) => void; onCoverRemove?: () => void }>) {
  const ids = useId();
  const { draft } = form.state;
  const bad = form.shown("tagline") !== "";
  return (
    <>
    <section aria-label="Banner and details" className={cx("card cr-card cr-details cr-g")} data-sec="details" id="cr-details" tabIndex={-1}>
      <BannerField onPick={onCover} onRemove={onCoverRemove} state={form.state} />
      <CrField
        aside={`${[...draft.tagline].length} / ${CREATE_TAGLINE_MAX}`}
        error={<CrErr message={form.shown("tagline")} path="tagline" />}
        help="Shown on cards and the presale page"
        helpId={`${ids}-tag-help`}
        htmlFor={`${ids}-tag`}
        label="Short description"
      >
        <TextArea
          aria-describedby={[bad ? "cr-error-tagline" : null, `${ids}-tag-help`].filter(Boolean).join(" ")}
          aria-invalid={bad || undefined}
          className={cx(createSlots.description)}
          data-f="tagline"
          id={`${ids}-tag`}
          maxLength={CREATE_TAGLINE_MAX * 2}
          onBlur={() => createStore.touch("tagline")}
          onChange={(event) => {
            const line = event.currentTarget.value.replace(/[\r\n]+/g, " ");
            if ([...line].length <= CREATE_TAGLINE_MAX) {
              edit({ tagline: line });
            }
          }}
          onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }}
          placeholder="e.g. Onchain FX for stablecoins on Sui"
          rows={2}
          value={draft.tagline}
        />
      </CrField>
    </section>
    <LinksField form={form} />
    <Readiness issues={form.issues} state={form.state} />
    <div className={cx("cr-actions cr-sticky-action")} data-toast-clear="">
      <KitButton onClick={() => goToStep("raise")}>Back</KitButton>
      <KitButton loading={form.state.phase === "loading"} loadingLabel="Loading your draft" onClick={() => review(form.issues)} variant="primary">Continue to review</KitButton>
    </div>
    </>
  );
}

// ---------- Raise ----------

/** Why a pool can't be picked. One line, as every help is. */
function poolVenueHelp(state: CreateState): string {
  const cetus = venueAvailable(state, "cetus");
  const bluefin = venueAvailable(state, "bluefin");
  if (cetus && bluefin) return "";
  if (!cetus && !bluefin) return "Can’t check the pools. Reload to try again";
  if (cetus) return "Can’t check Bluefin. Reload to try again";
  if (cetusPaused()) return "";
  return state.cetusTiers === null ? "Can’t check Cetus. Reload to try again" : `Cetus doesn’t take ${quoteSymbol(state.draft)}`;
}

/** The target in dollars at the same price used to validate the minimum; nothing for a coin that is a dollar. */
function targetInDollars(state: CreateState): string {
  const { quote_type: quote, target } = state.draft;
  const price = Number(selectedRaiseQuoteUsd(state));
  if (coreCoin(quote)?.category === "Stablecoin" || !(price > 0) || !(target > 0)) return "";
  return `≈ ${usd(target * price, 0)} today`;
}

const TARGET_HELP = {
  closes: "The sale closes when it reaches this.",
  most: "It takes no more than this.",
  over: "It can go over: everyone gets the same share, the rest back.",
} as const;

function targetHelp(draft: CreateDraft): string {
  if (draft.launch_when_filled) return TARGET_HELP.closes;
  return liftsFromStart(draft) && draft.lift_hard_cap ? TARGET_HELP.most : TARGET_HELP.over;
}

/** What is raised, from when and for how long. The contract fixes the window from the start: a scheduled one, else the publish. */
function RaiseCard({ form }: Readonly<{ form: Form }>) {
  const ids = useId();
  const { draft, nowMs } = form.state;
  const closes = draft.start_ms === null ? `${dayCount(draft.days)} after you publish` : utc(draft.start_ms + draft.days * DAY);
  const startError = form.shown("start_ms");
  return (
    <Card id="raise" title="Raise">
      <div className={cx("cr-grid")}>
        <RaiseCoinField form={form} />
        <CrField
          aside={targetInDollars(form.state)}
          error={<CrErr message={form.shown("target")} path="target" />}
          help={<OneOf shown={targetHelp(draft)} texts={Object.values(TARGET_HELP)} />}
          htmlFor={`${ids}-target`}
          label="Target"
        >
          <Field form={form} id={`${ids}-target`} label="Target" path="target" precision={presaleTargetDecimals(draft.quote_type)} suf={<RaiseUnit draft={draft} />} type="money" />
        </CrField>
        <CrField error={<CrErr message={startError} path="start_ms" />} help={draft.start_ms === null ? "Leave it empty to open when you publish." : `Opens ${utc(draft.start_ms)}.`} helpId={`${ids}-opens-help`} htmlFor={`${ids}-opens`} label="Opens">
          <TextField
            aria-describedby={[`${ids}-opens-help`, startError ? "cr-error-start_ms" : null].filter(Boolean).join(" ")}
            aria-invalid={startError !== "" || undefined}
            data-f="start_ms"
            id={`${ids}-opens`}
            max={startFieldText(nowMs + CREATE_START_MAX_AHEAD_MS)}
            min={startFieldText(nowMs)}
            onBlur={() => createStore.touch("start_ms")}
            onChange={(event) => edit({ start_ms: parseStartField(event.currentTarget.value) })}
            size="lg"
            type="datetime-local"
            value={startFieldText(draft.start_ms)}
          />
        </CrField>
        <CrField help={<EitherText on={draft.launch_when_filled} yes={`Closes at the target, or ${closes}.`} no={`Closes ${closes}.`} />} label="Runs for">
          <CrSeg label="Runs for" onChange={(days) => edit({ days })} options={saleDayOptions(draft.days).map((days) => [days, dayCount(days)] as const)} value={draft.days} />
        </CrField>
      </div>
    </Card>
  );
}

function PoolFeeField({ form }: Readonly<{ form: Form }>) {
  const id = useId();
  const { draft } = form.state;
  const tiers = draft.venue === "cetus" ? cetusTiersForQuote(draft.quote_type, form.state.cetusTiers)
    : venueTiers("bluefin").filter(([spacing, fee]) => bluefinTierSupported(form.state.bluefinOptions, spacing, fee));
  return (
    <CrField error={<CrErr message={form.shown("pool_fee")} path="pool_fee" />} help={tiers.length === 0 ? "No pool fee works with this raise coin." : "What traders pay on each swap."} htmlFor={id} label="Pool fee">
      <SelectField aria-describedby={form.shown("pool_fee") ? "cr-error-pool_fee" : undefined} aria-label="Pool fee" data-f="pool_fee" disabled={tiers.length === 0} id={id} onChange={(event) => edit({ pool_fee: Number(event.currentTarget.value) })} size="lg" value={draft.pool_fee}>
        {!tiers.some(([, fee]) => fee === draft.pool_fee) ? <option disabled value={draft.pool_fee}>{ppmPct(draft.pool_fee)} (unavailable)</option> : null}
        {tiers.map(([, fee]) => (
          <option key={fee} value={fee}>
            {ppmPct(fee)}
          </option>
        ))}
      </SelectField>
    </CrField>
  );
}

/** What happens once the raise is done: the pool traders use, when it opens, and how buyers get their coins. */
function LaunchCard({ form }: Readonly<{ form: Form }>) {
  const { draft } = form.state;
  const venueHelp = poolVenueHelp(form.state);
  return (
    <Card id="launch" title="Pool at launch" titled>
      <div className={cx("cr-grid")}>
        <CrField error={<CrErr message={form.shown("venue")} path="venue" />} help={venueHelp || undefined} label="Pool">
          <CrSeg disabled={(venue) => !venueAvailable(form.state, venue)} label="Pool venue" onChange={(venue) => edit({ venue })} options={[["cetus", <DexIdentity key="cetus" venue="cetus" />], ["bluefin", <DexIdentity key="bluefin" venue="bluefin" />]]} value={draft.venue} />
        </CrField>
        <PoolFeeField form={form} />
        <CrField help={<EitherText on={draft.launch_when_filled} yes="Stops at the target; the pool can launch once it fills." no="Launches at the scheduled end, even if it fills earlier." />} label="Launch timing">
          <CrSeg label="Launch timing" onChange={(launch_when_filled) => edit({ launch_when_filled })} options={[[true, "At target"], [false, "At scheduled end"]]} value={draft.launch_when_filled} />
        </CrField>
        <CrField help="Launch the pool within this, or anyone can cancel and refund everyone." label="Launch window">
          <CrSeg label="Launch window" onChange={(lp_days) => edit({ lp_days })} options={CREATE_LP_DAYS.map((days) => [days, `${days} days`] as const)} value={draft.lp_days} />
        </CrField>
      </div>
      <LaunchFacts state={form.state} />
      <BuyerVesting form={form} />
    </Card>
  );
}

/** What the pool opens with. The figures on top of the step state the market caps. */
export function LaunchFacts({ state }: Readonly<{ state: Pick<CreateState, "draft" | "fees" | "logoPreview" | "logoUrl"> }>) {
  const terms = draftTerms(state.draft, state.fees);
  return (
    <dl className={cx("cr-kv")}>
      <div>
        <dt>Pool opens with</dt>
        <dd className="num"><CoinAmount amount={terms.poolTokens} state={state} /> + <RaiseAmount amount={terms.poolQuote} draft={state.draft} /></dd>
      </div>
    </dl>
  );
}

/** What these wallets raise when each puts in only the minimum, and whether that fills the target. Both lines are there from the start. */
function ReachLine({ draft, minimum, walletCount, noun }: Readonly<{ draft: CreateDraft; minimum: number; walletCount: number; noun: string }>) {
  const known = minimum > 0 && walletCount > 0 && draft.target > 0;
  const enough = known && capacityAgainst(minimum, walletCount, draft.target) >= 0;
  let verdict = "Set the target first";
  if (known) verdict = enough ? "Enough for the target" : "Below the target";
  return (
    <span className={cx("cr-check-line", known && (enough ? "ok" : "todo"))}>
      {enough ? <CheckIcon strokeWidth={2.2} /> : <i />}
      <span className={cx("cr-capacity")}>
        <span>If all pay the minimum: <strong>{minimum > 0 && walletCount > 0 ? <RaiseAmount amount={minimum * walletCount} draft={draft} /> : "—"}</strong></span>
        <span>{walletCount > 0 ? walletCount.toLocaleString("en-US") : "0"} {noun} · {verdict}</span>
      </span>
    </span>
  );
}

const STOPS_HELP = {
  on: "Takes only what is left of the target; launches at the scheduled end.",
  off: "It can go over the target; everyone gets the same share.",
  always: "Always on for a sale that launches at the target.",
} as const;

function stopsHelp(draft: CreateDraft): string {
  if (draft.launch_when_filled) return STOPS_HELP.always;
  return draft.lift_hard_cap ? STOPS_HELP.on : STOPS_HELP.off;
}

function LiftLimits({ form }: Readonly<{ form: Form }>) {
  const ids = useId();
  const { draft } = form.state;
  const open = draft.eligibility === "open";
  const anyone = draft.lift_access === "anyone";
  const newcomers = useRef<HTMLDivElement>(null);
  useStateReveal(draft.lift_access, newcomers);
  const { slots } = liftSlots(draft, allowlistForChecks(form.state));
  return (
    <div className={cx("cr-sub cr-lift")}>
      <SmoothHeight>
        <div className={cx("cr-parts")}>
          <div className={cx("cr-grid")}>
            <CrField help={<EitherText on={liftsFromStart(draft)} yes="As long as the sale, so no maximum ever applies." no="From then on a wallet has no maximum." />} label="Starts">
              <CrSeg label="When limits lift" onChange={(lift_hours) => edit({ lift_hours })} options={CREATE_LIFT_HOURS.map((hours) => [hours, LIFT_LABELS[hours]!] as const)} value={draft.lift_hours} />
            </CrField>
            <CrField help={anyone ? "Any wallet can join then." : "Only wallets that could already join."} label="Open to">
              <CrSeg label="Who can join once limits lift" onChange={(lift_access) => edit({ lift_access })} options={[["eligible", open ? "Same wallets" : "Allowlist"], ["anyone", "Anyone"]]} value={draft.lift_access} />
            </CrField>
          </div>
          {anyone ? (
            <div className={cx("cr-parts")} ref={newcomers}>
              <div className={cx("cr-grid")}>
                <CrField error={<CrErr message={form.shown("lift_max_wallets")} path="lift_max_wallets" />} help="Counting everyone who joined before." htmlFor={`${ids}-lift-wallets`} label="Maximum participating wallets">
                  <Field form={form} id={`${ids}-lift-wallets`} label="Maximum participating wallets once limits lift" max={CREATE_MAX_WALLETS * 10} path="lift_max_wallets" type="int" />
                </CrField>
                <CrField error={<CrErr message={form.shown("lift_min")} path="lift_min" />} htmlFor={`${ids}-lift-min`} label="Minimum contribution per wallet">
                  <Field form={form} id={`${ids}-lift-min`} label="Minimum contribution per new wallet" path="lift_min" suf={<RaiseUnit draft={draft} />} type="money" />
                </CrField>
              </div>
              <ReachLine draft={draft} minimum={draft.lift_min} noun="open slots" walletCount={Math.max(0, slots)} />
            </div>
          ) : null}
        </div>
      </SmoothHeight>
      {/* A sale that launches at the target stops there by itself: the row stays, so choosing it moves nothing. */}
      <div className={cx("cr-toggle-row plain")}>
        <span className={cx("cr-toggle-text")}>
          <b>Stop at the target</b>
          <OneOf shown={stopsHelp(draft)} texts={Object.values(STOPS_HELP)} />
        </span>
        <CrSwitch checked={draft.launch_when_filled || draft.lift_hard_cap} disabled={draft.launch_when_filled} label="Stop at the target" onChange={(lift_hard_cap) => edit({ lift_hard_cap })} />
      </div>
    </div>
  );
}

/** Limits that lift for anyone as the sale opens leave an allowlist nothing to keep out. */
function opensToAnyone(draft: CreateDraft): boolean {
  return liftsFromStart(draft) && draft.lift_access === "anyone";
}

function allowlistHelp(draft: CreateDraft): string {
  return opensToAnyone(draft) ? "Limits lift with the sale, so anyone can join." : "Only wallets on your list, up to their own limit.";
}

/** "Anyone, 30,000 max", "Allowlist, 120 wallets": who can join, in a few words. */
function joinValue(draft: CreateDraft, listed: number | null): string {
  if (opensToAnyone(draft) && draft.lift_max_wallets > 0) return `Anyone, ${draft.lift_max_wallets.toLocaleString("en-US")} max`;
  if (draft.eligibility !== "open") return listed === null ? "Allowlist, no list yet" : `Allowlist, ${listed.toLocaleString("en-US")} wallets`;
  return draft.max_wallets > 0 ? `Anyone, ${draft.max_wallets.toLocaleString("en-US")} max` : "Anyone";
}

function JoinCard({ form, onList, allowlistActions }: Readonly<{ form: Form; onList: (file: File) => void; allowlistActions?: AllowlistActions }>) {
  const ids = useId();
  const { draft } = form.state;
  const open = draft.eligibility === "open";
  const allowlist = allowlistForChecks(form.state);
  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file) onList(file);
  };
  const fileInput = useRef<HTMLInputElement>(null);
  const liftId = useId();
  const limits = useRef<HTMLDivElement>(null);
  useStateReveal(draft.eligibility, limits);
  const fold = useCardFold(form, (section) => section === "join");
  return (
    <FoldCard fold={fold} id="join" title="Who can join" value={joinValue(draft, allowlist?.leaf_count ?? null)}>
      <SmoothHeight>
        <div className={cx("cr-parts")}>
          <div className={cx("cr-grid")}>
            <CrField help={open ? "Any wallet, within the limits below." : allowlistHelp(draft)} label="Access">
              <CrSeg label="Who can join" onChange={(eligibility) => edit({ eligibility })} options={[["open", "Anyone"], ["allowlist", "Allowlist"]]} value={draft.eligibility} />
            </CrField>
            {open ? (
              <CrField error={<CrErr message={form.shown("max_wallets")} path="max_wallets" />} htmlFor={`${ids}-wallets`} label="Maximum participating wallets">
                <Field form={form} id={`${ids}-wallets`} label="Maximum participating wallets" max={CREATE_MAX_WALLETS * 10} path="max_wallets" type="int" />
              </CrField>
            ) : null}
          </div>
          <div className={cx("cr-parts")} ref={limits}>
            {open ? (
              <>
                <div className={cx("cr-grid")}>
                  <CrField error={<CrErr message={form.shown("wallet_cap")} path="wallet_cap" />} htmlFor={`${ids}-cap`} label="Maximum contribution per wallet">
                    <Field form={form} id={`${ids}-cap`} label="Maximum contribution per wallet" path="wallet_cap" suf={<RaiseUnit draft={draft} />} type="money" />
                  </CrField>
                  <CrField error={<CrErr message={form.shown("min_commitment")} path="min_commitment" />} htmlFor={`${ids}-min`} label="Minimum contribution per wallet">
                    <Field form={form} id={`${ids}-min`} label="Minimum contribution per wallet" path="min_commitment" suf={<RaiseUnit draft={draft} />} type="money" />
                  </CrField>
                </div>
                <ReachLine draft={draft} minimum={draft.min_commitment} noun="wallets" walletCount={draft.max_wallets} />
              </>
            ) : (
              <AllowlistCard actions={allowlistActions} busy={form.state.allowlistUploading} count={allowlist?.leaf_count ?? null} error={form.shown("allowlist")} input={<FileField accept=".csv,text/csv,text/plain" hidden onChange={pick} ref={fileInput} />} onUpload={() => fileInput.current?.click()} symbol={allowlist && !allowlistFitsQuote(allowlist.quote_type, draft.quote_type) ? quoteDisplaySymbol(draftQuote({ quote_type: allowlist.quote_type }).symbol) : quoteSymbol(draft)} />
            )}
          </div>
        </div>
      </SmoothHeight>
      <div className={cx("cr-toggle-row")}>
        <span className={cx("cr-toggle-text")}><b>Lift limits near the end</b></span>
        <CrSwitch checked={draft.lift} controls={liftId} label="Lift limits near the end" onChange={(lift) => edit({ lift })} />
      </div>
      <Collapse focusOnClose={() => document.querySelector<HTMLButtonElement>('[aria-label="Lift limits near the end"]')} id={liftId} keepMounted={false} open={draft.lift}>
        <LiftLimits form={form} />
      </Collapse>
    </FoldCard>
  );
}

/** A share set by Blast: grey, with a lock that names it. */
function Locked({ text }: Readonly<{ text: string }>) {
  return (
    <span className={cx("cr-tile-value locked")}>
      {text}
      <span aria-label="Locked, set by Blast" className={cx("cr-lock")} role="img"><LockIcon strokeWidth={2} /></span>
    </span>
  );
}

/** One fixed share: how much it is, what it comes to, and what happens to it. An error takes the last line. */
function Tile({ tone, label, value, amount, note, error, locked }: Readonly<{ tone: AllocationTone; label: string; value: ReactNode; amount: ReactNode; note: ReactNode; error?: ReactNode; locked?: boolean }>) {
  return (
    <div className={cx("cr-tile", locked && "locked")}>
      <span className={cx("cr-tile-label")}><AllocationDot tone={tone} />{label}</span>
      {value}
      <span className={cx("cr-tile-sub")}>{amount}</span>
      <CrMessage help={note}>{error}</CrMessage>
    </div>
  );
}

const span = (length: number, unit: CreateBuyerVesting["duration_unit"]) => `${length} ${VESTING_UNIT_LABEL[unit]}`;

/** "Vests 12 mo from launch, 1-mo cliff", on one line. */
const vestSummary = (row: CreateBuyerVesting, from: string) =>
  row.duration > 0 ? `Vests ${span(row.duration, row.duration_unit)} from ${from}${row.cliff ? `, ${row.cliff}-${VESTING_UNIT_LABEL[row.cliff_unit]} cliff` : ""}` : undefined;

/** A recipient's vesting: the same switch as the buyers'; its "Vesting" label shows where the column header does not. */
function RecipientVesting({ form, path, row, scope }: Readonly<{ form: Form; path: string; row: CreateRecipient; scope: string }>) {
  return (
    <span className={cx("cr-vest-t")}>
      <span aria-hidden="true" className={cx("cr-vest-name")}>Vesting</span>
      <CrSwitch checked={row.vest} describedBy={form.shown(path) ? `cr-error-${path}` : undefined} label={`${scope}: Vesting for ${row.label || "recipient"}`} onChange={(vest) => createStore.edit((draft) => setPath(draft, path, vest))} path={path} />
    </span>
  );
}

function VestingFields({ form, path, row, scope, fromClaim = false }: Readonly<{ form: Form; path: string; row: CreateBuyerVesting; scope: string; fromClaim?: boolean }>) {
  const vestId = useId();
  return (
    <div className={cx("cr-vest")}>
      <div className={cx("cr-grid")}>
        {(["cliff", "duration"] as const).map((field) => {
          const unitField = `${field}_unit` as const;
          const unit = row[unitField];
          const label = field === "duration" ? "Fully vested after" : "Cliff";
          const accessible = `${scope} ${field === "duration" ? "vesting length" : "cliff"}`;
          return (
            <CrField htmlFor={`${vestId}-${field}`} key={field} label={label}>
              <div className={cx("cr-unit")}>
                <Field className="cr-xs" form={form} id={`${vestId}-${field}`} label={`${accessible}, in ${unit}`} path={`${path}.${field}`} type="int" />
                <SelectField aria-label={`${accessible} unit`} className={cx(createSlots.unitSelect)} size="lg" data-f={`${path}.${unitField}`} onChange={(event) => createStore.edit((draft) => setPath(draft, `${path}.${unitField}`, event.currentTarget.value))} value={unit}>
                  {vestingUnitOptions(unit).map((option) => <option key={option} value={option}>{option}</option>)}
                </SelectField>
              </div>
            </CrField>
          );
        })}
      </div>
      <CrMessage help={vestSummary(row, fromClaim ? "each claim" : "launch")}><CrErr message={form.shown(`${path}.vest`)} path={`${path}.vest`} /></CrMessage>
    </div>
  );
}

/** Whether buyers get everything at once: one switch, and the schedule under it once it is on. */
function BuyerVesting({ form }: Readonly<{ form: Form }>) {
  const row = form.state.draft.buyer_vesting;
  const disclosureId = useId();
  return (
    <div className={cx("cr-buyer-vesting")} id="cr-vesting">
      <div className={cx("cr-toggle-row")}>
        <span className={cx("cr-toggle-text")}>
          <b>Buyer vesting</b>
          <EitherText on={row.vest} yes="Buyers’ coins unlock over time, from their claim." no="Buyers get everything when they claim." />
        </span>
        <CrSwitch checked={row.vest} controls={disclosureId} describedBy={form.shown("buyer_vesting.vest") ? "cr-error-buyer_vesting.vest" : undefined} label="Presale buyers vesting" onChange={(vest) => createStore.edit((draft) => setPath(draft, "buyer_vesting.vest", vest))} path="buyer_vesting.vest" />
      </div>
      <Collapse className={cx(createSlots.buyerSchedule)} id={disclosureId} open={row.vest}>
        <VestingFields form={form} fromClaim path="buyer_vesting" row={row} scope="Presale buyers" />
      </Collapse>
    </div>
  );
}

type RecipientList = "token_recipients" | "raise_recipients" | "fee_recipients";

function totalFeeShare(bps: number, form: Form): string {
  const { fees, draft } = form.state;
  const token = pctText(bps * (10_000 - fees.lp_fee_meme_bps) / 10_000);
  const quote = pctText(bps * (10_000 - fees.lp_fee_quote_bps) / 10_000);
  return `${token === quote ? token : `${token} token / ${quote} ${quoteSymbol(draft)}`} of all trading fees`;
}

/** What a wallet's share comes to and when it arrives. The contract pays every share in the transaction that opens the pool. */
function shareNote(form: Form, list: RecipientList, row: CreateRecipient | CreateFeeRecipient): ReactNode {
  const { draft } = form.state;
  if (!("vest" in row)) return totalFeeShare(row.bps, form);
  const when = row.vest && row.duration > 0 ? `over ${span(row.duration, row.duration_unit)}` : "at launch";
  if (!(row.bps > 0)) return `Paid ${when}`;
  return list === "token_recipients"
    ? <><CoinAmount amount={(draft.supply * row.bps) / 10_000} state={form.state} /> {when}</>
    : <><RaiseAmount amount={(draft.target * row.bps) / 10_000} draft={draft} /> {when}</>;
}

/** Who else gets a share, said before anyone is added. */
const ADD_NOTE: Readonly<Record<RecipientList, string>> = {
  token_recipients: "Team, treasury or partners, paid when the pool opens",
  raise_recipients: "Wallets paid from the raise when the pool opens",
  fee_recipients: "Wallets paid from every trade",
};

function Recipients({ form, list, lead }: Readonly<{ form: Form; list: RecipientList; lead?: ReactNode }>) {
  const rows = form.state.draft[list] as readonly (CreateRecipient | CreateFeeRecipient)[];
  const rowKeys = useRowKeys(rows.length);
  const fees = list === "fee_recipients";
  const remove = (index: number) => {
    rowKeys.drop(index);
    createStore.edit((draft) => ({ ...draft, [list]: (draft[list] as readonly unknown[]).filter((_, at) => at !== index) }) as CreateDraft);
    createStore.set((current) => ({ touched: new Set([...current.touched].filter((path) => !path.startsWith(`${list}.`))) }));
  };
  const keyed = rows.map((row, at) => ({ row, rowKey: rowKeys.keys[at] ?? (-1 - at) }));
  if (!rows.length && !lead) return null;
  const scope = list === "token_recipients" ? "Token split" : list === "raise_recipients" ? "Raise split" : "Trading fees";
  return (
    <div className={cx("cr-recs", fees && "fees")}>
      <div aria-hidden="true" className={cx("cr-columns")}>
        <span />
        <span>Recipient</span>
        <span>Wallet</span>
        <span>Share</span>
        {fees ? null : <span>Vesting</span>}
      </div>
      {lead}
      {keyed.map(({ row, rowKey }, index) => {
        const self = "self" in row && row.self;
        const name = self ? "Your" : `${row.label || "Recipient"}'s`;
        // One line under the row: what the wallet gets, or what is wrong with its address or its share.
        const note = <CrMessage help={shareNote(form, list, row)}><CrErr message={form.shown(`${list}.${index}.bps`)} path={`${list}.${index}.bps`} /></CrMessage>;
        return (
          <div className={cx("cr-rec-group")} key={rowKey}>
            <div className={cx("cr-rec")} data-rec={`${list}.${index}`}>
              <AllocationDot other={index} tone="other" />
              {self ? (
                <>
                  <b className={cx("cr-me")}>You</b>
                  <span className={cx("cr-wallet")}>{form.state.selfAddress ? shortAddress(form.state.selfAddress, 10, 8) : "Your wallet"}</span>
                </>
              ) : (
                <>
                  <Field className="cr-lbl" form={form} label={`${scope}: recipient name`} maxLength={20} path={`${list}.${index}.label`} placeholder="Name" size="md" type="text" />
                  <Field className="cr-addr" form={form} label={`${scope}: ${walletLabel(row.label || "Recipient")}`} note={note} path={`${list}.${index}.address`} size="md" type="addr" />
                </>
              )}
              <Field className="cr-pct" form={form} label={`${scope}: ${name} share`} path={`${list}.${index}.bps`} size="md" suf="%" type="pct" />
              {!fees && "vest" in row ? <RecipientVesting form={form} path={`${list}.${index}.vest`} row={row} scope={scope} /> : null}
              {self ? null : (
                <IconButton aria-label={`Remove ${row.label || "recipient"}`} className={cx(createSlots.close)} onClick={() => remove(index)} title="Remove" tone="muted">
                  <CloseIcon strokeWidth="2" />
                </IconButton>
              )}
              {self ? note : null}
            </div>
            {!fees && "vest" in row ? (
              <Collapse focusOnClose={() => document.querySelector<HTMLElement>(`#cr [data-rec="${list}.${index}"] [role="switch"]`)} keepMounted={false} open={row.vest}>
                <VestingFields form={form} path={`${list}.${index}`} row={row} scope={`${scope}: ${row.label || "Recipient"}`} />
              </Collapse>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function AddRecipient({ form, list, max }: Readonly<{ form: Form; list: RecipientList; max: number }>) {
  const count = form.state.draft[list].length;
  const add = () => {
    createStore.edit((draft) => ({ ...draft, [list]: [...draft[list], list === "fee_recipients" ? emptyFeeRecipient() : emptyRecipient()] }) as CreateDraft);
    focusNextFrame(() => document.querySelector<HTMLInputElement>(`#cr [data-f="${list}.${count}.label"]`), { preventScroll: true });
  };
  return (
    <div className={cx("cr-add")}>
      <KitButton disabled={count >= max} onClick={add} size="xs">Add recipient</KitButton>
      <span>{count >= max ? `All ${max} places are taken` : ADD_NOTE[list]}</span>
    </div>
  );
}

function SplitCard({ form }: Readonly<{ form: Form }>) {
  const { draft, fees } = form.state;
  const terms = draftTerms(draft, fees);
  const total = draft.buyers_bps + draft.pool_bps + fees.token_bps + sumBps(draft.token_recipients);
  const fold = useCardFold(form, (section, path) => section === "split" && !inBuyerVesting(path));
  return (
    <FoldCard about={<>Who gets the <CoinAmount amount={draft.supply} state={form.state} /></>} fold={fold} id="split" title="Token split" value={`Buyers ${pctText(draft.buyers_bps)}, pool ${pctText(draft.pool_bps)}${recipientsNote(draft.token_recipients.length)}`}>
      <AllocationDonut label="Token split" note={<CrTotal bps={total} />} portions={tokenPortions(form.state)}>
        <div className={cx("cr-tiles")}>
          <Tile amount={<CoinAmount amount={terms.buyersTokens} state={form.state} />} error={<CrErr message={form.shown("buyers_bps")} path="buyers_bps" />} label="Presale buyers" note={draft.buyer_vesting.vest ? "Unlock from their claim" : "Claimed after launch"} tone="public" value={<Field className="cr-pct" form={form} label="Presale buyers share" path="buyers_bps" size="md" suf="%" type="pct" />} />
          <Tile amount={<CoinAmount amount={terms.poolTokens} state={form.state} />} error={<CrErr message={form.shown("pool_bps")} path="pool_bps" />} label="Liquidity pool" note="Locked forever" tone="pool" value={<Field className="cr-pct" form={form} label="Liquidity pool share" path="pool_bps" size="md" suf="%" type="pct" />} />
          <Tile amount={<CoinAmount amount={(draft.supply * fees.token_bps) / 10_000} state={form.state} />} label="Blast" locked note="Only if the sale succeeds" tone="blast" value={<Locked text={pctText(fees.token_bps)} />} />
        </div>
      </AllocationDonut>
      <Recipients form={form} list="token_recipients" />
      <AddRecipient form={form} list="token_recipients" max={CREATE_MAX_RECIPIENTS} />
    </FoldCard>
  );
}

function RaiseSplitCard({ form }: Readonly<{ form: Form }>) {
  const { draft, fees } = form.state;
  const terms = draftTerms(draft, fees);
  const fold = useCardFold(form, (section) => section === "rsplit");
  return (
    <FoldCard about={<>Who gets the <RaiseAmount amount={draft.target} draft={draft} /> target. Anything above it goes back to buyers.</>} fold={fold} id="rsplit" title="Raise split" value={`Pool ${pctText(Math.max(0, terms.lpBps))}, Blast ${pctText(fees.raise_bps)}${recipientsNote(draft.raise_recipients.length)}`}>
      <AllocationDonut label="Raise split" note={terms.lpBps === 0 ? <span className={cx("cr-total bad")}>Pool 0%</span> : <CrTotal bps={10_000 + Math.max(0, -terms.lpBps)} />} portions={raisePortions(form.state)}>
        <div className={cx("cr-tiles")}>
          <Tile amount={<RaiseAmount amount={terms.poolQuote} draft={draft} />} error={<CrErr message={terms.lpBps > 0 ? "" : "No share left for the pool"} path="rsplit_total" />} label="Liquidity pool" locked note="Locked forever" tone="pool" value={<span className={cx("cr-tile-value")}>{pctText(Math.max(0, terms.lpBps))}</span>} />
          <Tile amount={<RaiseAmount amount={(draft.target * fees.raise_bps) / 10_000} draft={draft} />} label="Blast" locked note="Only if the sale succeeds" tone="blast" value={<Locked text={pctText(fees.raise_bps)} />} />
        </div>
      </AllocationDonut>
      <Recipients form={form} list="raise_recipients" />
      <AddRecipient form={form} list="raise_recipients" max={CREATE_MAX_RECIPIENTS} />
    </FoldCard>
  );
}

function FeesCard({ form }: Readonly<{ form: Form }>) {
  const { draft, fees } = form.state;
  const equal = fees.lp_fee_meme_bps === fees.lp_fee_quote_bps;
  const feeBasis = equal
    ? "Trading fees"
    : `Token / ${quoteSymbol(draft)} fees`;
  const remaining = equal
    ? pctText(10_000 - fees.lp_fee_quote_bps)
    : `${pctText(10_000 - fees.lp_fee_meme_bps)} of token fees / ${pctText(10_000 - fees.lp_fee_quote_bps)} of ${quoteSymbol(draft)} fees`;
  const holders = (
    <div className={cx("cr-rec")}>
      <AllocationDot tone="public" />
      <b className={cx("cr-me")}>Holders</b>
      <span className={cx("cr-wallet")}>{draft.holders_bps > 0 ? "Daily rewards to eligible holders" : "No holder rewards"}</span>
      <Field className="cr-pct" form={form} label="Holders share of remaining fees" path="holders_bps" size="md" suf="%" type="pct" />
      <CrMessage help={totalFeeShare(draft.holders_bps, form)} />
    </div>
  );
  const fold = useCardFold(form, (section) => section === "fees");
  const self = draft.fee_recipients.find((row) => row.self);
  const others = draft.fee_recipients.length - (self ? 1 : 0);
  return (
    <FoldCard about="Paid from every trade, for as long as the pool trades. These shares never vest." fold={fold} id="fees" title="Trading fees" value={`Holders ${pctText(draft.holders_bps)}${self ? `, you ${pctText(self.bps)}` : ""}${recipientsNote(others)}`}>
      <AllocationDonut label="Trading fees" note={<CrTotal bps={draft.holders_bps + sumBps(draft.fee_recipients)} />} portions={feePortions(form.state)}>
        <div className={cx("cr-fee-box")}>
          <span className={cx("cr-fee-box-text")}>
            <span className={cx("cr-tile-label")}>Blast fee</span>
            <span className={cx("cr-tile-sub")}>{feeBasis}</span>
          </span>
          <Locked text={equal ? pctText(fees.lp_fee_quote_bps) : `${pctText(fees.lp_fee_meme_bps)} / ${pctText(fees.lp_fee_quote_bps)}`} />
        </div>
        <CrMessage help={`Shares of the other ${remaining}`}><CrErr message={form.shown("fee_total")} path="fee_total" /></CrMessage>
      </AllocationDonut>
      <Recipients form={form} lead={holders} list="fee_recipients" />
      <AddRecipient form={form} list="fee_recipients" max={CREATE_MAX_FEE_RECIPIENTS} />
    </FoldCard>
  );
}

/**
 * The Create form (the CreateToken, CreateRaise and Create boards): the
 * current step's cards, every figure updating as it is typed, each field's
 * error shown once it is left (or all of them once Review was pressed), and
 * focus moving to the named field when the creator follows an issue (the
 * page opens that field's step first).
 */
export function CreateForm({
  state,
  issues,
  onLogo,
  onCover,
  onCoverRemove,
  onList,
  allowlistActions,
}: Readonly<{
  state: CreateState;
  issues: readonly CreateIssue[];
  onLogo: (file: File) => void;
  onCover?: (file: File) => void;
  onCoverRemove?: () => void;
  onList: (file: File) => void;
  allowlistActions?: AllowlistActions;
}>) {
  const run = useShellActions();
  const region = useRef<HTMLFieldSetElement>(null);
  useFeedbackReveal(state.phase, region);
  const blockUpload = (event: { target: EventTarget; preventDefault(): void; stopPropagation(): void }) => {
    if (state.phase === "ready" || !(event.target instanceof Element) || !event.target.closest("[data-cr-upload]")) return false;
    event.preventDefault();
    event.stopPropagation();
    if (state.phase === "visitor") run("openSignIn");
    return true;
  };
  const form = useMemo<Form>(() => {
    const bad = new Map(issues.map((issue) => [issue.path, issue.message]));
    return {
      state,
      issues,
      shown: (path) => (state.tried || state.touched.has(path) || (path.endsWith(".vest") && bad.has(path)) ? (bad.get(path) ?? "") : ""),
    };
  }, [state, issues]);

  const showRaise = state.step === "raise";
  // The page has opened the field's step (and its disclosure); focus it and bring it into view.
  const flash = state.flash;
  useEffect(() => {
    if (!flash) return;
    const section = document.getElementById(`cr-${flash.section}`);
    const issueFields: Readonly<Record<string, string>> = { reach: "max_wallets", lift_reach: "lift_min", split_total: "buyers_bps", rsplit_total: "raise_recipients.0.bps", fee_total: "holders_bps" };
    const path = issueFields[flash.path] ?? flash.path;
    const field = (path === "venue" ? region.current?.querySelector<HTMLElement>('[aria-label="Pool venue"] button:not(:disabled)') : document.querySelector<HTMLElement>(`#cr [data-f="${path}"]`)) ?? section?.querySelector<HTMLElement>("[aria-invalid=true], input, button");
    field?.focus({ preventScroll: true });
    (field ?? section)?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
  }, [flash]);

  return (
    <fieldset
      aria-busy={state.phase === "loading" || undefined}
      aria-label="Presale draft"
      ref={region}
      className={cx("cr cr-fields")}
      disabled={state.phase === "loading" || state.publishLocked}
      inert={state.phase === "loading" || state.publishLocked}
      hidden={state.step === "review"}
      id="cr"
      onClickCapture={(event) => {
        // A switch clicks its own hidden checkbox after the press; that click says nothing about the pointer.
        const echo = event.target instanceof Element && event.target.matches('input[aria-hidden="true"]');
        if (!blockUpload(event) && !echo) event.currentTarget.toggleAttribute("data-pointer-reveal", event.detail > 0);
      }}
      onKeyDownCapture={(event) => { event.currentTarget.removeAttribute("data-pointer-reveal"); if (event.key === "Enter" || event.key === " ") blockUpload(event); }}
    >
      {state.step === "token" ? <TokenStep form={form} onLogo={onLogo} /> : null}
      <AllocationStep active={showRaise} key={`${state.ownerId}:${state.draftId}`}>
        {showRaise ? <><div><PresaleMarketCaps draft={state.draft} fees={state.fees} /><FactRows rows={[presaleFeeRow(shownPresaleFee(state))]} /></div><RaiseCard form={form} /><LaunchCard form={form} /></> : null}
        <FoldList>
          {showRaise ? <JoinCard allowlistActions={allowlistActions} form={form} onList={onList} /> : null}
          <SplitCard form={form} />
          <RaiseSplitCard form={form} />
          <FeesCard form={form} />
        </FoldList>
        {showRaise ? (
          <div className={cx("cr-actions cr-sticky-action")} data-toast-clear="">
            <KitButton onClick={() => goToStep("token")}>Back</KitButton>
            <KitButton loading={state.phase === "loading"} loadingLabel="Loading your draft" onClick={() => goToStep("details")} variant="primary">Continue to details</KitButton>
          </div>
        ) : null}
      </AllocationStep>
      {state.step === "details" ? <DetailsStep form={form} onCover={onCover} onCoverRemove={onCoverRemove} /> : null}
    </fieldset>
  );
}

function RaiseCoinField({ form }: Readonly<{ form: Form }>) {
  const { draft } = form.state;
  const quotes = availablePickerQuotes(form.state);
  const quoteProblem = quoteUnavailableReason(form.state, draft.quote_type);
  return (
    <CrField
      error={<CrErr message={form.shown("quote_type")} path="quote_type" />}
      help={quotes.length === 0 ? `${quoteProblem} Reload to try again. Your draft is kept.` : <OneOf shown={quoteProblem ? "Choose another coin. Amounts stay as they are." : quoteRowHelp(quoteSymbol(draft))} texts={quotes.map(({ symbol }) => quoteRowHelp(quoteDisplaySymbol(symbol)))} />}
      label="Raised in"
    >
      {quotes.length === 1 && !quoteProblem ? (
        <span aria-label={`Raised in ${quoteSymbol(draft)}`} role="img" className={cx("cr-quote")}><QuoteMark symbol={quoteSymbol(draft)} />{quoteSymbol(draft)}</span>
      ) : (
        <DisclosureButton
          aria-haspopup="dialog"
          aria-label={quoteProblem ? "Choose an available raise coin" : `Raised in ${quoteSymbol(draft)}. Change`}
          variant="field"
          aria-describedby="cr-error-quote_type"
          aria-invalid={form.shown("quote_type") !== "" || undefined}
          data-cr-quote=""
          data-f="quote_type"
          disabled={quotes.length === 0}
          onClick={() => createStore.set({ quoteOpen: true })}
        >
          <QuoteMark symbol={quoteSymbol(draft)} />
          {quoteProblem ? "Choose a coin" : quoteSymbol(draft)}
        </DisclosureButton>
      )}
    </CrField>
  );
}
