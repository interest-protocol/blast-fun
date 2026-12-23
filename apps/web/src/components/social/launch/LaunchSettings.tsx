import { useId, type ReactNode } from "react";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { SplitBar } from "#web/components/blast-ui/SplitBar.tsx";
import { FieldGroup, SelectField, TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { FactRows, FormSection } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { UnderlineTabs } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";
import { venueName } from "@blast/core/lib/format.ts";
import { ppmPct } from "@blast/core/web/format.ts";
import { memeAtomicSupply } from "@interest-protocol/blast-sdk/launchpad/template";
import {
  LAUNCH_VENUES, launchCreatorFeeRecipient, launchFeeTotalBps, launchFigures, launchSplit,
  launchVenueTiers, pct, poolQuoteBps, sumBps, type LaunchDraft, type LaunchRecipient, type LaunchRules, type LaunchVenue,
} from "@blast/core/modules/social/launch/model.ts";
import { CrErr, CrField, CrSeg } from "../create/fields";
import { splitShades } from "../create/create-colors.ts";
import { CreatorRecipientField, Field, RecipientRows } from "./LaunchForm";
import { edit, launchAmountsFact, shown, supplyTotalBps, type Form } from "./launch-form-model";
import { compact, creatorRecipientLabel, quoteLabel } from "./launch-format";
import { advancedRowOfIssue, isCreatorRecipientIssue, launchFieldsLocked, launchStore, visibleIssues, type LaunchAdvancedRow } from "./launch-store";
import { revealControl } from "./launch-reveal";
import { LaunchUnit as Unit } from "#web/components/blast-ui/blocks/launch/LaunchUnit.tsx";
import styles from "./launch-card.module.css";

function keyedRecipients(rows: readonly LaunchRecipient[]): readonly { key: string; recipient: LaunchRecipient }[] {
  const said = new Map<string, number>();
  return rows.map((recipient) => {
    const says = `${recipient.address}|${recipient.label}|${recipient.bps}`;
    const before = said.get(says) ?? 0;
    said.set(says, before + 1);
    return { key: before === 0 ? says : `${says}#${before}`, recipient };
  });
}

/** Wallets a launch on its way already pays. Their addresses stay open to copy while the form is locked. */
function PaidWallets({ rows, unnamed }: Readonly<{ rows: readonly LaunchRecipient[]; unnamed: string }>) {
  return <div className={styles.group}>
    {keyedRecipients(rows).map(({ key, recipient }) => (
      <div className={styles.fact} key={key}>
        <span>{recipient.label || unnamed} <CopyAddress copyLabel="Copy this address" inline value={recipient.address} /></span>
        <b>{pct(recipient.bps)}</b>
      </div>
    ))}
  </div>;
}

/** Only the body locks while publishing. Reading a setting or copying a recipient stays available. */
export function LaunchSection({ aside, children, icon, locked, name, open, onToggle, value, warning }: Readonly<{
  aside?: ReactNode;
  children: ReactNode;
  icon?: ReactNode;
  locked: boolean;
  name: string;
  open: boolean;
  onToggle: () => void;
  value: ReactNode;
  warning?: string;
}>) {
  const id = useId();
  return (
    <FormSection data-advanced-panel="" icon={icon} id={id} label={name} open={open} value={value} warning={warning} onToggle={() => {
      onToggle();
      if (!open) revealControl(id);
    }}>
      <div className={styles.sectionBody}>
        <fieldset className={styles.settings} disabled={locked}>{children}</fieldset>
        {aside}
      </div>
    </FormSection>
  );
}

function Allocation({ parts }: Readonly<{ parts: readonly (readonly [string, number])[] }>) {
  const colors = splitShades(parts.map(([, bps]) => bps));
  return <SplitBar parts={parts.map(([label, bps], i) => [bps, colors[i]!, label] as const)} />;
}

function Fixed({ label, scope, value, suffix = "%" }: Readonly<{ label: string; scope: string; value: string; suffix?: string }>) {
  return (
    <CrField label={label}>
      <FieldGroup size="lg">
        <TextField aria-label={label + " · " + scope} disabled size="lg" value={value} />
        {suffix}
      </FieldGroup>
    </CrField>
  );
}

function Share({ form, path, label }: Readonly<{ form: Form; path: string; label: string }>) {
  const id = useId();
  return <CrField error={<CrErr message={shown(form, path)} path={path} />} htmlFor={id} label={label}>
    <Field form={form} id={id} label={label + (path === "sell_burn_bps" ? " (%)" : path.endsWith("_fee_bps") ? " (% of pool fees)" : " (% of supply)")} path={path} suf="%" type="pct" />
  </CrField>;
}

function PoolSplit({ form }: Readonly<{ form: Form }>) {
  const { draft } = form.state;
  const total = launchFeeTotalBps(draft);
  const remaining = draft.holders_fee_bps + 10_000 - total;
  const message = total === 10_000 ? "" : (total > 10_000 ? "Reduce by " : "Allocate ") + pct(Math.abs(total - 10_000));
  return (
    <div className={styles.group}>
      <div className={styles.fact}><h3>Pool fee split</h3><span className={styles.total} data-over={total !== 10_000 || undefined}>Adds up to {pct(total)}</span></div>
      <Allocation parts={[["Creator", draft.creator_fee_bps], ["Holders", draft.holders_fee_bps], ["Auto LP", draft.auto_lp_fee_bps], ["Burn", draft.burn_fee_bps], ["Wallets", sumBps(draft.fee_recipients)]]} />
      <div className={styles.feeFields}>
        <Share form={form} path="creator_fee_bps" label="Creator" />
        <Share form={form} path="holders_fee_bps" label="Holders" />
        <Share form={form} path="auto_lp_fee_bps" label="Auto LP" />
        <Share form={form} path="burn_fee_bps" label="Burn" />
      </div>
      <CrErr message={form.state.reviewed ? message : ""} path="fee_total" />
      {message && remaining >= 0 && <KitButton variant="text" onClick={() => edit({ holders_fee_bps: remaining })}>Set holders to {pct(remaining)}</KitButton>}
      {!launchFieldsLocked(form.state) && <RecipientRows add="Add fee wallet" form={form} label="Pool fees" list="fee_recipients" />}
      <CrErr message={shown(form, "fee_recipients")} path="fee_recipients" />
    </div>
  );
}

function FixedFees({ form }: Readonly<{ form: Form }>) {
  const { rules } = form;
  const token = form.state.draft.symbol || "Token";
  const quote = quoteLabel(form.state.draft.quote_type);
  const sides = rules.pool_fee_quote_bps === rules.pool_fee_meme_bps ? [["", rules.pool_fee_quote_bps] as const]
    : [[quote, rules.pool_fee_quote_bps] as const, [token, rules.pool_fee_meme_bps] as const];
  return <>
    <div className={styles.group}>
      <h3>Pool fees before the split</h3>
      {sides.map(([symbol, share]) => <div className={styles.feeFields} key={symbol + share}>
        <Fixed scope="Pool fees" label={("To split " + symbol).trim()} value={String((10_000 - share) / 100)} />
        <Fixed scope="Pool fees" label={("Blast " + symbol).trim()} value={String(share / 100)} />
      </div>)}
    </div>
    <div className={styles.group}>
      <div className={styles.fact}><h3>Curve fees</h3><span>{pct(rules.quote_fee_bps)} {quote}{rules.meme_fee_bps > 0 && " + " + pct(rules.meme_fee_bps) + " " + token}</span></div>
      <div className={styles.feeFields}>
        <Fixed scope="Curve fees" label="Creator" value={String((10_000 - rules.protocol_fee_share_bps) / 100)} />
        <Fixed scope="Curve fees" label="Blast" value={String(rules.protocol_fee_share_bps / 100)} />
      </div>
    </div>
  </>;
}

function recipientFallback(kind: ReturnType<typeof launchCreatorFeeRecipient>["kind"]): string {
  if (kind === "account") return "Your Blast account";
  // An X account with no handle yet, or half an address, pays nobody.
  return kind === "invalid" ? "No recipient yet" : "Your wallet";
}

export function CreatorFees({ form }: Readonly<{ form: Form }>) {
  const { draft, recipientOpen, context, missingCreatorX, draftEpoch, editorEpoch } = form.state;
  const recipient = launchCreatorFeeRecipient(draft);
  const fallback = recipientFallback(recipient.kind);
  const total = launchFeeTotalBps(draft);
  const locked = launchFieldsLocked(form.state);
  const errors = form.state.reviewed ? form.issues : [];
  // Closed over an X account with no handle, the row would otherwise read "Your wallet".
  const unset = recipient.kind === "invalid" && !recipientOpen;
  const warning = missingCreatorX || unset || errors.some(isCreatorRecipientIssue) ? "Check recipient"
    : total !== 10_000 ? pct(total) + " total" : errors.some(issue => issue.section === "fees") ? "Check fees" : undefined;
  const saved = locked && draft.fee_recipients.length > 0 && <PaidWallets rows={draft.fee_recipients} unnamed="Fee wallet" />;
  return <LaunchSection aside={saved} locked={locked} name="Creator fees" open={recipientOpen}
    onToggle={() => launchStore.set({ recipientOpen: !recipientOpen })}
    value={<>{creatorRecipientLabel(draft) ?? fallback} · {pct(draft.creator_fee_bps)}</>} warning={warning}>
    <div className={styles.group} data-creator-destination="">
      <CreatorRecipientField form={form} key={[draftEpoch, editorEpoch, form.state.resetRevision].join(":")} xAvailable={context.creator_x_available === true} />
    </div>
    <PoolSplit form={form} />
    <FixedFees form={form} />
  </LaunchSection>;
}

function Curve({ form }: Readonly<{ form: Form }>) {
  const ids = useId();
  const { draft } = form.state;
  const unit = quoteLabel(draft.quote_type);
  const figures = launchFigures(draft, form.rules);
  const pool = poolQuoteBps(form.rules);
  const amounts = launchAmountsFact(form, unit);
  return <>
    <div className={styles.group}>
      <div className={styles.fact}><h3>Graduation</h3><span>{figures ? compact(figures.terminal / figures.opening) + "×" : "—"}</span></div>
      <div className={styles.fields}>
      <CrField error={<CrErr message={shown(form, "virtual_quote")} path="virtual_quote" />} htmlFor={`${ids}-v`} label="Starting liquidity">
        <Field form={form} id={`${ids}-v`} label={`Starting liquidity in ${unit}`} path="virtual_quote" suf={<Unit symbol={unit} />} type="money" />
      </CrField>
      <CrField error={<CrErr message={shown(form, "graduation_target")} path="graduation_target" />} htmlFor={`${ids}-t`} label="Raise target">
        <Field form={form} id={`${ids}-t`} label={`Raise target in ${unit}`} path="graduation_target" suf={<Unit symbol={unit} />} type="money" />
      </CrField>
      </div>
      <FactRows rows={[{ label: "Starting liquidity", value: "Virtual, not paid" }, ...(amounts ? [amounts] : [])]} />
    </div>
    <div className={styles.group}>
      <h3>Raise allocation</h3>
      <Allocation parts={[["Pool", pool], ["Blast", form.rules.protocol_quote_bps]]} />
      <div className={styles.feeFields}>
        <Fixed scope="Raise allocation" label="Pool" value={String(pool / 100)} />
        <Fixed scope="Raise allocation" label="Blast" value={String(form.rules.protocol_quote_bps / 100)} />
      </div>
      <FactRows rows={[{ label: "Pool opens with", value: figures ? <>{compact(figures.poolQuote)} <Unit symbol={unit} /></> : null }]} />
    </div>
  </>;
}

/** A supply over 100%: the curve that would fit, and where a press on "Reduce supply" lands. */
function supplyFix(draft: LaunchDraft, rules: LaunchRules) {
  const over = supplyTotalBps(draft, rules) - 10_000;
  const curve = draft.curve_bps - over;
  if (over <= 0) return { over, curve, lands: null } as const;
  if (curve > 0) return { over, curve, lands: "curve" } as const;
  return { over, curve, lands: sumBps(draft.recipients) > 0 ? "team" : "pool" } as const;
}

/** Wallets that get tokens at graduation, and what the whole supply adds up to. Nothing else changes until the creator says so. */
function TeamWallets({ form }: Readonly<{ form: Form }>) {
  const { draft } = form.state;
  const split = launchSplit(draft, form.rules);
  const { over, curve, lands } = supplyFix(draft, form.rules);
  return <div className={styles.group} data-f={lands === "team" ? "recipients" : undefined}>
    <div className={styles.fact}><h3>Team wallets</h3><b>{split.allocated_bps > 0 ? pct(split.allocated_bps) : "None"}</b></div>
    {launchFieldsLocked(form.state) ? null : <RecipientRows add="Add team wallet" form={form} label="Team wallet" list="recipients" />}
    <FactRows rows={[
      ...(draft.recipients.length > 0 ? [{ label: "Tokens arrive", value: "At graduation" }] : []),
      ...(split.unallocated_bps > 0 ? [{ label: "Locked forever", value: pct(split.unallocated_bps) }] : []),
      { label: "Total supply", value: pct(10_000 + Math.max(over, 0)), total: true, ...(over > 0 && { tone: "down" as const }) },
    ]} />
    {lands === "curve" ? <KitButton data-f="recipients" onClick={() => edit({ curve_bps: curve })} size="lg">Set curve to {pct(curve)}</KitButton> : null}
    <CrErr message={over > 0 ? "" : shown(form, "recipients")} path="recipients" />
  </div>;
}

function Supply({ form }: Readonly<{ form: Form }>) {
  const { draft } = form.state;
  const split = launchSplit(draft, form.rules);
  const id = useId();
  return <>
    <div className={styles.group}>
      <div className={styles.fact}><h3>Token supply</h3><b>{compact(Number(memeAtomicSupply(draft.decimals)) / 10 ** draft.decimals)}</b></div>
      <Allocation parts={[["Curve", split.curve_bps], ["Pool", split.pool_bps], ["Blast", split.protocol_bps], ["Team", split.allocated_bps], ["Locked", split.unallocated_bps]]} />
      <div className={styles.allocationFields}>
        <Share form={form} path="curve_bps" label="Curve" />
        <div data-f={supplyFix(draft, form.rules).lands === "pool" ? "recipients" : undefined}><Share form={form} path="pool_bps" label="Pool" /></div>
      </div>
      <FactRows rows={[{ label: "Blast", value: pct(split.protocol_bps) }]} />
    </div>
    <TeamWallets form={form} />
    <div className={styles.group}>
      <h3>Token settings</h3>
      <div className={styles.fields}>
        <CrField label="Unsold tokens" htmlFor={id + "-unsold"}>
          <SelectField id={id + "-unsold"} size="lg" value={draft.burnable ? "burn" : "lock"} onChange={event => edit({ burnable: event.currentTarget.value === "burn" })}>
            <option value="burn">Burn</option><option value="lock">Lock forever</option>
          </SelectField>
        </CrField>
        <CrField label="Decimals" htmlFor={id + "-decimals"} error={<CrErr path="decimals" message={shown(form, "decimals")} />}>
          <SelectField id={id + "-decimals"} data-f="decimals" size="lg" value={draft.decimals} onChange={event => edit({ decimals: Number(event.currentTarget.value) })}>
            {form.rules.meme_decimals.map(n => <option key={n} value={n}>{n}</option>)}
          </SelectField>
        </CrField>
        <Share form={form} path="sell_burn_bps" label="Sell burn" />
      </div>
    </div>
  </>;
}

function Pool({ form }: Readonly<{ form: Form }>) {
  const ids = useId();
  const { draft } = form.state;
  const { rules } = form;
  const tiers = launchVenueTiers(rules, draft.venue, draft.quote_type);
  const available = LAUNCH_VENUES.filter(venue => launchVenueTiers(rules, venue, draft.quote_type).length);
  const spacing = tiers.find(([, fee]) => fee === draft.pool_fee)?.[0];
  const figures = launchFigures(draft, rules);
  const unit = quoteLabel(draft.quote_type);
  return <>
    <div className={styles.group}>
      <div className={styles.fact}><h3>Pool at graduation</h3><span>{tiers.length} fee {tiers.length === 1 ? "tier" : "tiers"}</span></div>
      <div className={styles.poolFields}>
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
          disabled={tiers.length === 0 || (tiers.length === 1 && tiers[0]?.[1] === draft.pool_fee)}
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
        <Fixed label="Tick spacing" scope="Pool" value={spacing?.toString() ?? "—"} suffix="" />
      </div>
    </div>
    <div className={styles.group}>
      <h3>Pool opens with</h3>
      <FactRows rows={[
        { label: unit, value: figures ? compact(figures.poolQuote) : null },
        { label: draft.symbol || "Tokens", value: figures ? compact(figures.poolTokens) : null },
      ]} />
    </div>
  </>;
}

const tabs = ["curve", "supply", "pool"] as const;
const names = { curve: "Curve", supply: "Supply", pool: "Pool" };
export function AdvancedSection({ form }: Readonly<{ form: Form }>) {
  const { advancedOpen, advancedTab, draft } = form.state;
  const errors = form.state.reviewed ? visibleIssues(form.state, form.issues).map(advancedRowOfIssue) : [];
  const problem = errors.find(row => row !== null);
  const value = <>{venueName(draft.venue)} · {ppmPct(draft.pool_fee)}{draft.graduation_target > 0 && <> · {compact(draft.graduation_target)} <Unit symbol={quoteLabel(draft.quote_type)} /></>}</>;
  return <LaunchSection locked={false} name="Advanced" onToggle={() => launchStore.set({ advancedOpen: !advancedOpen })}
    open={advancedOpen} warning={problem ? "Check " + names[problem].toLowerCase() : undefined} value={value}>
    <UnderlineTabs<LaunchAdvancedRow> label="Advanced" tabs={tabs} names={names} tab={advancedTab}
      className={styles.tabs} onTab={advancedTab => launchStore.set({ advancedTab })} />
    <fieldset className={styles.settings} disabled={launchFieldsLocked(form.state)}>
      {advancedTab === "curve" && <Curve form={form} />}
      {advancedTab === "supply" && <Supply form={form} />}
      {advancedTab === "pool" && <Pool form={form} />}
    </fieldset>
    {advancedTab === "supply" && launchFieldsLocked(form.state) && draft.recipients.length > 0 ? <PaidWallets rows={draft.recipients} unnamed="Team wallet" /> : null}
  </LaunchSection>;
}
