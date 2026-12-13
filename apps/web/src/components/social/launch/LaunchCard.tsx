"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { Fragment, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";

import { Button, DisclosureButton, IconButton } from "#web/components/blast-ui/Button.tsx";
import { Collapse } from "#web/components/blast-ui/Collapse.tsx";
import { CoinPostQuantumMark } from "#web/components/blast-ui/CoinPostQuantumMark.tsx";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { ControlChevron } from "#web/components/blast-ui/ControlChevron.tsx";
import { FieldGroup, FileField, SelectField, TextArea, TextField } from "#web/components/blast-ui/TextField.tsx";
import { Switch } from "#web/components/blast-ui/Checkbox.tsx";
import { ProgressBar } from "#web/components/blast-ui/ProgressBar.tsx";
import { Popover, PopoverSurface } from "#web/components/blast-ui/Popover.tsx";
import { Sheet, SheetClose, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { Glass } from "#web/components/blast-ui/kit/Glass.tsx";
import { CheckIcon, SearchIcon } from "#web/components/blast-ui/Icons.tsx";
import { TickerText } from "#web/components/blast-ui/Ticker.tsx";
import { ppmPct } from "@blast/core/web/format.ts";
import {
  LAUNCH_DESCRIPTION_MAX,
  LAUNCH_HANDLE_MAX,
  launchFeeTotalBps,
  LAUNCH_LINK_MAX,
  LAUNCH_VENUES,
  launchFigures,
  launchMaxAmount,
  launchOwnSui,
  launchSplit,
  launchVenueTiers,
  pct,
  type LaunchIssue,
  type LaunchRecipient,
  type LaunchRules,
  type LaunchVenue,
} from "@blast/core/modules/social/launch/model.ts";
import { bareTelegram, bareXHandle } from "@blast/core/modules/social/sales/validate.ts";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { refreshWalletCoinBalance, useWalletCoinBalance } from "../coins/use-wallet-coin-balance";
import { launchFeeLabel, launchShortfall } from "./launch-funding";
import { UploadIcon } from "../create/create-icons";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { cx, createSlots } from "../create/cx";
import { CoinMark, CrErr, CrField, CrSeg } from "../create/fields";
import { QuoteMark } from "../create/QuoteMark";
import { CreatorRecipientField, Field } from "./LaunchForm";
import { edit, shown, type Form } from "./launch-form-model";
import { launchFieldsLocked, launchFirstBuyLocked, setLaunchAdvancedOpen, toggleLaunchAdvancedRow, launchStore, launchPublishAction, selectedPostQuantum, switchLaunchQuote, reviewLaunch, type LaunchState } from "./launch-store";
import { launchBlockedReason, launchCostSentence, launchPublishBlocked } from "./launch-review-model";
import { compact, creatorRecipientLabel, quoteLabel } from "./launch-format";
import { lcx, launchSlots } from "./lcx";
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
        title={error || value}
      >
        {link.mark}
        <span className={styles.slotLabel} data-kind={link.kind}>{value || link.label}</span>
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
          <p className={styles.pickerNone} role="status">No coin matches “{query.trim()}”.</p>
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

/** One Advanced row: what it is, what it is set to, and its controls in place. */
/**
 * A row of Advanced: its header always works, its fields do not. A creator
 * resuming a launch has every setting locked, and they still need to read the
 * curve, the pool and the fees they are about to commit to — so the lock goes
 * around the body. Locking the header instead hid the whole description of the
 * coin behind a button that could not be pressed.
 */
function AdvancedRow({
  aside,
  children,
  locked,
  name,
  open,
  onToggle,
  value,
}: Readonly<{
  aside?: ReactNode;
  children: ReactNode;
  locked: boolean;
  name: string;
  open: boolean;
  onToggle: () => void;
  value: ReactNode;
}>) {
  const id = useId();
  return (
    <>
      <Button aria-controls={id} aria-expanded={open} className={styles.advRow} onClick={onToggle} variant="ghost">
        <span className={styles.advName}>{name}</span>
        <span className={styles.advValue}>{value}</span>
        <ControlChevron />
      </Button>
      <Collapse data-advanced-panel="" id={id} open={open}>
        <fieldset className={styles.settings} disabled={locked}>
          <div className={styles.advBody}>{children}</div>
        </fieldset>
        {/* Outside the lock, because what it holds is read, not edited: a
            nested enabled fieldset cannot reopen anything inside a disabled
            one, so a copy button in there would be dead while resuming —
            and copying an address is reading. */}
        {aside ? <div className={styles.advBody}>{aside}</div> : null}
      </Collapse>
    </>
  );
}


/**
 * Everything the contracts let a creator change, folded away: a trader who
 * wants the defaults never opens it, and one row is open at a time.
 */
function AdvancedSection({ form, creatorXAvailable, ids, locked }: Readonly<{ form: Form; creatorXAvailable: boolean; ids: string; locked: boolean }>) {
  const { advancedOpen: advOpen, advancedRow: row } = form.state;
  const { draft } = form.state;
  const rules = form.rules;
  const unit = quoteLabel(draft.quote_type);
  const split = launchSplit(draft, rules);
  const tiers = launchVenueTiers(rules, draft.venue, draft.quote_type);
  const creatorRecipient = creatorRecipientLabel(draft);
  const feeTotal = launchFeeTotalBps(draft);

  return (
    <div className={styles.advanced}>
      <DisclosureButton
        aria-expanded={advOpen}
        className={styles.advToggle}
        onClick={() => setLaunchAdvancedOpen(!advOpen)}
      >
        Advanced
      </DisclosureButton>
      <Collapse data-advanced-panel="" open={advOpen}>
        <AdvancedRow locked={locked} name="About" onToggle={() => toggleLaunchAdvancedRow("about")} open={row === "about"} value={draft.description || "Add a description"}>
          <TextArea
            aria-label="What this coin is"
            data-f="description"
            maxLength={LAUNCH_DESCRIPTION_MAX}
            onBlur={() => launchStore.touch("description")}
            onChange={(event) => edit({ description: event.currentTarget.value })}
            rows={3}
            value={draft.description}
          />
          <CrErr message={shown(form, "description")} path="description" />
        </AdvancedRow>

        <AdvancedRow
          locked={locked}
          name="Graduation"
          onToggle={() => toggleLaunchAdvancedRow("curve")}
          open={row === "curve"}
          value={`${compact(draft.graduation_target)} ${unit} · curve ${pct(split.curve_bps)}`}
        >
          <div className={styles.fields}>
            <CrField error={<CrErr message={shown(form, "virtual_quote")} path="virtual_quote" />} htmlFor={`${ids}-v`} label="Starts at">
              <Field form={form} id={`${ids}-v`} label="Starting liquidity" path="virtual_quote" suf={unit} type="money" />
            </CrField>
            <CrField error={<CrErr message={shown(form, "graduation_target")} path="graduation_target" />} htmlFor={`${ids}-t`} label="Graduates at">
              <Field form={form} id={`${ids}-t`} label="Raise target" path="graduation_target" suf={unit} type="money" />
            </CrField>
            <CrField error={<CrErr message={shown(form, "curve_bps")} path="curve_bps" />} htmlFor={`${ids}-curve`} label="Coins to sell">
              <Field form={form} id={`${ids}-curve`} label="Share of supply on the curve" path="curve_bps" suf="%" type="pct" />
            </CrField>
            <CrField error={<CrErr message={shown(form, "pool_bps")} path="pool_bps" />} htmlFor={`${ids}-pool`} label="Coins in the pool">
              <Field form={form} id={`${ids}-pool`} label="Share of supply in the pool" path="pool_bps" suf="%" type="pct" />
            </CrField>
          </div>
        </AdvancedRow>

        <AdvancedRow locked={locked} name="Pool" onToggle={() => toggleLaunchAdvancedRow("pool")} open={row === "pool"} value={`${venueLabel(draft.venue)} · ${ppmPct(draft.pool_fee)}`}>
          <div className={styles.fields}>
            <CrField error={<CrErr message={shown(form, "venue")} path="venue" />} label="Venue">
              <CrSeg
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
              />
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
          open={row === "fees"}
          value={`${creatorRecipient ?? "You"} ${pct(draft.creator_fee_bps)} · holders ${pct(draft.holders_fee_bps)}`}
        >
          <div className={styles.fields}>
            <CrField
              error={<CrErr message={shown(form, "creator_fee_bps")} path="creator_fee_bps" />}
              htmlFor={`${ids}-you`}
              label={creatorRecipient ? `${creatorRecipient} keeps` : "You keep"}
            >
              <Field form={form} id={`${ids}-you`} label="Your share of pool fees" path="creator_fee_bps" suf="%" type="pct" />
            </CrField>
            <CrField error={<CrErr message={shown(form, "holders_fee_bps")} path="holders_fee_bps" />} htmlFor={`${ids}-hold`} label="Holders">
              <Field form={form} id={`${ids}-hold`} label="Holders’ share of pool fees" path="holders_fee_bps" suf="%" type="pct" />
            </CrField>
            <CrField error={<CrErr message={shown(form, "auto_lp_fee_bps")} path="auto_lp_fee_bps" />} htmlFor={`${ids}-lp`} label="Back into the pool">
              <Field form={form} id={`${ids}-lp`} label="Auto-LP share of pool fees" path="auto_lp_fee_bps" suf="%" type="pct" />
            </CrField>
            <CrField error={<CrErr message={shown(form, "burn_fee_bps")} path="burn_fee_bps" />} htmlFor={`${ids}-burn`} label="Burned">
              <Field form={form} id={`${ids}-burn`} label="Buyback and burn share of pool fees" path="burn_fee_bps" suf="%" type="pct" />
            </CrField>
            <span className={styles.fieldsLabel}>Adds up to</span>
            <span className={styles.total} data-over={feeTotal !== 10_000 || undefined}>
              {pct(feeTotal)}
            </span>
          </div>
          <CrErr message={shown(form, "fee_total")} path="fee_total" />
          <CreatorRecipientField form={form} xAvailable={creatorXAvailable} />
        </AdvancedRow>
      </Collapse>
    </div>
  );
}

/**
 * The coin a creator raises in: the two we expect in the row, every other one
 * the deployment admits behind More, searchable — we support more than fit.
 */
function PairRow({ form }: Readonly<{ form: Form }>) {
  const { draft } = form.state;
  const rules = form.rules;
  const shortlist = rules.quotes.slice(0, 2);
  const [picking, setPicking] = useState(false);
  const picked = shortlist.includes(draft.quote_type) ? null : draft.quote_type;
  return (
    <>
      <div className={styles.pair}>
        <span className={styles.pairLabel}>Pair</span>
        <Glass className={styles.seg}>
          {shortlist.map((quote) => (
            <Button
              aria-pressed={quote === draft.quote_type}
              className={styles.segButton}
              key={quote}
              onClick={() => switchLaunchQuote(quote, rules)}
              variant="segment"
            >
              <QuoteMark size={24} symbol={quoteLabel(quote)} />
              {quoteLabel(quote)}
            </Button>
          ))}
          {rules.quotes.length > shortlist.length ? (
            <Button
              aria-expanded={picking}
              aria-haspopup="dialog"
              aria-pressed={picked !== null}
              className={styles.segButton}
              data-more=""
              onClick={() => setPicking(true)}
              variant="segment"
            >
              {picked ? (
                <>
                  <QuoteMark size={24} symbol={quoteLabel(picked)} />
                  {quoteLabel(picked)}
                </>
              ) : (
                "More"
              )}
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
  creatorXAvailable = false,
  onLogo,
}: Readonly<{
  form: Form;
  creatorXAvailable?: boolean;
  onLogo: (file: File) => void;
}>) {
  const ids = useId();
  const { state, rules } = form;
  const { draft } = state;
  const unit = quoteLabel(draft.quote_type);
  // What a started launch has already sent is fixed; the first buy and Launch are not.
  const locked = launchFieldsLocked(state);
  const figures = launchFigures(draft, rules);

  return (
    <div className={clsx("k-card", styles.card)}>
      <fieldset className={styles.settings} disabled={locked}>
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
              <p className={cx("cr-err") + " " + styles.linkError} data-err={link.path} id={`cr-error-${link.path}`} key={link.kind} role="status">
                <b className={styles.linkErrorWho}>{`${link.label} `}</b>
                <DiagnosticText message={message} />
              </p>
            ) : null;
          })}
        </div>
      ) : null}

      <PairRow form={form} key={`pair-${state.draftId}`} />

      <div className={styles.summary}>
        <div className={styles.curve}>
          <div className={styles.curveEnds}>
            <span>
              Starts at <b>{figures ? `${compact(figures.opening)} ${unit}` : "—"}</b>
            </span>
            <span>
              Graduates at <b>{figures ? `${compact(figures.terminal)} ${unit}` : "—"}</b>
            </span>
          </div>
          <ProgressBar className={styles.curveBar} pct={firstBuyShare(draft.first_buy, draft.graduation_target)} small />
        </div>

        <ul className={styles.facts}>
          <li>
            <b>{pct(draft.creator_fee_bps)}</b>
            <span>Your pool fee share</span>
          </li>
          <li>
            <b>1B</b>
            <span>Coins made</span>
          </li>
        </ul>
      </div>

      <QuantumRow rules={rules} state={state} />
      </fieldset>

      {/* `checkingDraftEdit` too: the store refuses every edit while a draft
          check is in flight, so an open field would take digits and drop
          them — the same silent swallow as a published launch, for a few
          seconds instead of forever. */}
      <fieldset className={styles.settings} disabled={launchFirstBuyLocked(state) || state.checkingDraftEdit}>
        <CrField
          error={<CrErr message={shown(form, "first_buy")} path="first_buy" />}
          htmlFor={`${ids}-buy`}
          label="Buy first (optional)"
        >
          <Field form={form} id={`${ids}-buy`} label="Your first buy" path="first_buy" suf={unit} type="money" />
        </CrField>
      </fieldset>

      <LaunchAction form={form} />

      <AdvancedSection creatorXAvailable={creatorXAvailable} form={form} ids={ids} locked={locked} />
    </div>
  );
}

/**
 * The three things a coin cannot launch without, in reach of each other: the
 * picture that carries it in a feed, its name, and its ticker.
 */
function IdentityRow({ form, ids, onLogo }: Readonly<{ form: Form; ids: string; onLogo: (file: File) => void }>) {
  const { state } = form;
  const { draft } = state;
  const file = useRef<HTMLInputElement>(null);
  const logo = state.logoPreview ?? state.logoUrl;
  return (
    <div className={styles.identity}>
      <div className={clsx(cx("cr-logo-col"), styles.logoCol)}>
        <IconButton
          aria-label={logo ? "Replace the coin picture" : "Add the coin picture"}
          data-empty={(!logo && !draft.name.trim()) || undefined}
          className={clsx(cx(createSlots.logo), lcx(launchSlots.logo), styles.logo)}
          data-f="logo"
          disabled={state.saveConflict}
          onClick={() => file.current?.click()}
          variant="ghost"
        >
          <CoinMark draft={{ name: draft.name }} logo={logo} size="s112" />
          <span aria-hidden="true" className={clsx(cx("cr-logo-badge"), styles.upload)}>
            <UploadIcon />
          </span>
        </IconButton>
        <FileField
          accept="image/png,image/jpeg,image/webp"
          disabled={state.saveConflict}
          hidden
          onChange={(event) => {
            const picked = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (picked) onLogo(picked);
          }}
          ref={file}
        />
        <CrErr message={shown(form, "logo")} path="logo" />
      </div>
      <div className={styles.names}>
        <CrField error={<CrErr message={shown(form, "name")} path="name" />} htmlFor={`${ids}-name`} label="Name">
          <Field form={form} id={`${ids}-name`} label="Name" maxLength={64} path="name" placeholder="Coin name" type="text" />
        </CrField>
        <CrField error={<CrErr message={shown(form, "symbol")} path="symbol" />} htmlFor={`${ids}-sym`} label="Ticker">
          <Field form={form} id={`${ids}-sym`} label="Ticker" maxLength={32} path="symbol" placeholder="TICKER" pre="$" type="sym" />
        </CrField>
      </div>
      <div className={styles.links}>
        {LINKS.map((link) => (
          <LinkSlot form={form} key={link.kind} link={link} />
        ))}
      </div>
    </div>
  );
}

// Resumed launches use the budget of the remaining step. The worker publishes
// post-quantum coins, so the creator never needs the initial publish reserve there.
function needsPublishReserve(state: LaunchState): boolean {
  return !state.publishing && state.networkFees !== "blast" && !selectedPostQuantum(state);
}

function QuantumRow({ rules, state }: Readonly<{ rules: LaunchRules; state: LaunchState }>) {
  const quantum = selectedPostQuantum(state);
  const offer = !state.publishing ? state.context.post_quantum : state.stored?.post_quantum;
  const reserve = needsPublishReserve(state);
  const label = launchFeeLabel(BigInt(rules.creation_fee) + BigInt(quantum?.fee_mist ?? 0), reserve);
  if (!offer) return reserve ? <p className={styles.cost}>{label}</p> : null;
  return (
    <div className={styles.quantum}>
      <span className={styles.quantumName}>
        <CoinPostQuantumMark decorative />
        Post-quantum
      </span>
      <span className={styles.quantumFee}>{label}</span>
      <Switch
        aria-label="Post-quantum publishing"
        checked={Boolean(quantum)}
        disabled={state.sheetOpen || state.publishing}
        onCheckedChange={(on) => launchStore.set({ selectPostQuantum: on })}
      />
    </div>
  );
}

/** Check the selected signer before the first publish. Keep per-step checks at signing. */
function useLaunchFunding({ state, rules }: Form) {
  const { selfAddress, draft } = state;
  const check = state.networkFees === "wallet" && state.phase === "ready" && !state.saveConflict
    && !state.publishedLaunchId && needsPublishReserve(state);
  const queries = useAppQueryClient();
  const balance = useWalletCoinBalance(selfAddress, SUI_COIN_TYPE, check);
  if (!check || !selfAddress) return null;
  if (balance.status === "unavailable") {
    if (balance.retrying) return { pending: true, short: false, reason: "Checking SUI balance…", retry: null };
    const reason = balance.retry
      ? diagnosticMessage("Couldn’t check your SUI balance.", { code: balance.code, requestId: balance.requestId })
      : "Verify your selected wallet to check your SUI balance.";
    return { pending: false, short: false, reason, retry: balance.retry };
  }

  // Invalid edits belong to field validation. They must never reduce the reserve.
  const valid = draft.first_buy >= 0 && draft.first_buy <= launchMaxAmount(draft.quote_type);
  const own = launchOwnSui(valid ? draft : { ...draft, first_buy: 0 }, rules);
  if (balance.status === "loading") {
    // Use the previous read only to keep the deposit shortcut in place.
    const short = balance.lastAtoms !== undefined && launchShortfall(balance.lastAtoms, own) !== null;
    return { pending: true, short, reason: "Checking SUI balance…", retry: null };
  }
  const reason = launchShortfall(balance.atoms, own);
  return reason ? { pending: false, short: true, reason, retry: () => void refreshWalletCoinBalance(queries, selfAddress, SUI_COIN_TYPE) } : null;
}

function FundingActions({ funding, issues }: Readonly<{
  funding: NonNullable<ReturnType<typeof useLaunchFunding>>;
  issues: readonly LaunchIssue[];
}>) {
  const run = useShellActions();
  return (
    <div className={styles.fundingActions}>
      {funding.short ? <Button onClick={() => run("openDeposit")} size="sm" variant="secondary">Add funds</Button> : null}
      {funding.pending || funding.retry ? (
        <Button
          focusableDisabled
          loading={funding.pending}
          loadingLabel="Checking SUI balance"
          onClick={funding.retry ?? undefined}
          size="sm"
          variant="ghost"
        >Recheck balance</Button>
      ) : null}
      {issues.length > 0 ? <Button onClick={() => reviewLaunch(issues)} size="sm" variant="ghost">Check draft</Button> : null}
    </div>
  );
}

/**
 * Launch, and under it the one line that says why it is off, or what it costs.
 *
 * A draft that is not finished does not disable the button: pressing it is how
 * a creator asks what is left, and it answers by showing every field's error
 * at once (`reviewLaunch`) instead of leaving them silent until each field has
 * been visited. Only what the creator cannot fix here — a launch in flight, an
 * unverified or underfunded wallet, a picture still uploading, a draft that already launched —
 * closes it.
 */
function LaunchAction({ form }: Readonly<{ form: Form }>) {
  const { state, issues } = form;
  const { draft } = state;
  const ready = issues.length === 0;
  const noteId = useId();
  const funding = useLaunchFunding(form);
  const blocked = launchPublishBlocked(state, true) || funding !== null;
  const reason = funding?.reason ?? launchBlockedReason(state, issues);
  const cost = blocked || !ready ? null : launchCostSentence(state);
  return (
    <>
      <Button
        aria-describedby={reason ? noteId : undefined}
        className={styles.launch}
        data-launch=""
        disabled={blocked}
        onClick={() => (ready ? launchPublishAction.get()?.() : reviewLaunch(issues))}
        size="lg"
        variant="primary"
      >
        {state.publishing ? "Resume launch" : draft.symbol ? `Launch $${draft.symbol}` : "Launch"}
      </Button>
      {reason ? (
        <div className={styles.note}>
          <p id={noteId} role="status"><DiagnosticText message={reason} /></p>
          {funding ? <FundingActions funding={funding} issues={issues} /> : null}
        </div>
      ) : cost ? (
        <p className={styles.cost}>
          <TickerText symbols={[draft.symbol]} text={cost} />
        </p>
      ) : null}
    </>
  );
}

/** The first buy against the raise it is part of, for the bar above it. */
function firstBuyShare(firstBuy: number, target: number): number {
  if (!(target > 0) || !(firstBuy > 0)) return 0;
  return Math.min(100, Math.round((firstBuy / target) * 1000) / 10);
}

function venueLabel(venue: LaunchVenue): string {
  return venue.charAt(0).toUpperCase() + venue.slice(1);
}

export type { LaunchIssue };
