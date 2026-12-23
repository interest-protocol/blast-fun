import clsx from "clsx";
import { useId, type ReactNode } from "react";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Collapse } from "#web/components/blast-ui/Collapse.tsx";
import { ControlChevron } from "#web/components/blast-ui/ControlChevron.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { AlertCircleIcon } from "#web/components/blast-ui/Icons.tsx";
import { SplitBar } from "#web/components/blast-ui/SplitBar.tsx";
import { FieldGroup, SelectField, TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { UnderlineTabs } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";
import { venueName } from "@blast/core/lib/format.ts";
import { ppmPct } from "@blast/core/web/format.ts";
import { memeAtomicSupply } from "@interest-protocol/blast-sdk/launchpad/template";
import {
  LAUNCH_VENUES, launchCreatorFeeRecipient, launchFeeTotalBps, launchFigures, launchSplit,
  launchVenueTiers, pct, poolQuoteBps, sumBps, type LaunchRecipient, type LaunchVenue,
} from "@blast/core/modules/social/launch/model.ts";
import { CrErr, CrField, CrSeg } from "../create/fields";
import { splitShades } from "../create/create-colors.ts";
import { CreatorRecipientField, Field, OWN_WALLET_FEES, RecipientRows } from "./LaunchForm";
import { edit, launchAmountsNote, shown, type Form } from "./launch-form-model";
import { compact, creatorRecipientLabel, quoteLabel } from "./launch-format";
import { advancedRowOfIssue, amountsUnpriced, isCreatorRecipientIssue, launchFieldsLocked, launchStore, visibleIssues, type LaunchAdvancedRow } from "./launch-store";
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


/** Only the body locks while publishing. Reading a setting or copying a recipient stays available. */
function AdvancedRow({ aside, children, locked, name, note, open, onToggle, value, warning }: Readonly<{
  aside?: ReactNode;
  children: ReactNode;
  locked: boolean;
  name: string;
  note?: string | false;
  open: boolean;
  onToggle: () => void;
  value: ReactNode;
  warning?: string;
}>) {
  const id = useId();
  return (
    <div className={styles.advanced}>
      <KitButton aria-controls={id} aria-expanded={open} className={styles.advToggle} block wrap size="xl" onClick={() => {
        onToggle();
        if (!open) revealControl(id);
      }} variant="text">
        <span className={styles.advName}>{name}</span>
        <span className={styles.advValue} data-warning={warning || undefined}>
          {warning ? <><AlertCircleIcon aria-hidden="true" />{warning}</> : value}
        </span>
        <ControlChevron />
      </KitButton>
      {note && <p className={clsx(styles.gas, styles.rowNote)}>{note}</p>}
      <Collapse data-advanced-panel="" id={id} open={open}>
        <div className={styles.advBody}>
          <fieldset className={styles.settings} disabled={locked}>{children}</fieldset>
          {aside}
        </div>
      </Collapse>
    </div>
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
      {!launchFieldsLocked(form.state) && <RecipientRows add="Add fee wallet" color="var(--ink)" form={form} label="Pool fees" list="fee_recipients" />}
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

function recipientName(draft: Form["state"]["draft"]): string {
  const named = creatorRecipientLabel(draft);
  if (named) return named;
  switch (launchCreatorFeeRecipient(draft).kind) {
    case "account": return "Your Blast account";
    // An X account still without its handle, or an address still being typed.
    case "invalid": return "No recipient yet";
    default: return "Your wallet";
  }
}

export function CreatorFees({ form }: Readonly<{ form: Form }>) {
  const { draft, recipientOpen, context, missingCreatorX, draftEpoch, editorEpoch } = form.state;
  const recipient = launchCreatorFeeRecipient(draft);
  const total = launchFeeTotalBps(draft);
  const locked = launchFieldsLocked(form.state);
  const errors = form.state.reviewed ? form.issues : [];
  // Closed over an X account with no handle, the row asks for it.
  const unset = recipient.kind === "invalid" && !recipientOpen;
  const warning = missingCreatorX || unset || errors.some(isCreatorRecipientIssue) ? "Check recipient"
    : total !== 10_000 ? pct(total) + " total" : errors.some(issue => issue.section === "fees") ? "Check fees" : undefined;
  const saved = locked && draft.fee_recipients.length > 0 && <div className={styles.group}>
    {keyedRecipients(draft.fee_recipients).map(({ key, recipient: row }) => (
      <div className={styles.fact} key={key}>
        <span>{row.label || "Fee wallet"} <CopyAddress copyLabel="Copy this address" inline value={row.address} /></span>
        <b>{pct(row.bps)}</b>
      </div>
    ))}
  </div>;
  return <AdvancedRow aside={saved} locked={locked} name="Creator fees" open={recipientOpen}
    note={recipient.kind === "publishing_wallet" && !recipientOpen && OWN_WALLET_FEES}
    onToggle={() => launchStore.set({ recipientOpen: !recipientOpen })}
    value={<>{recipientName(draft)} · {pct(draft.creator_fee_bps)}</>} warning={warning}>
    <div className={styles.group} data-creator-destination="">
      <CreatorRecipientField form={form} key={[draftEpoch, editorEpoch, form.state.resetRevision].join(":")} segmented xAvailable={context.creator_x_available === true} />
    </div>
    <PoolSplit form={form} />
    <FixedFees form={form} />
  </AdvancedRow>;
}

function Curve({ form }: Readonly<{ form: Form }>) {
  const ids = useId();
  const { draft } = form.state;
  const unit = quoteLabel(draft.quote_type);
  const figures = launchFigures(draft, form.rules);
  const pool = poolQuoteBps(form.rules);
  const note = launchAmountsNote(form, unit);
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
      <span className={styles.hint}>
        {!amountsUnpriced(form.state) && "Starting liquidity is virtual. You don’t pay it."}
        {note && <> {note}</>}
      </span>
    </div>
    <div className={styles.group}>
      <h3>Raise allocation</h3>
      <Allocation parts={[["Pool", pool], ["Blast", form.rules.protocol_quote_bps]]} />
      <div className={styles.feeFields}>
        <Fixed scope="Raise allocation" label="Pool" value={String(pool / 100)} />
        <Fixed scope="Raise allocation" label="Blast" value={String(form.rules.protocol_quote_bps / 100)} />
      </div>
      <div className={styles.fact}>Opening pool liquidity <b>{figures ? <>{compact(figures.poolQuote)} <Unit symbol={unit} /></> : "—"}</b></div>
    </div>
  </>;
}

function Supply({ form }: Readonly<{ form: Form }>) {
  const { draft } = form.state;
  const split = launchSplit(draft, form.rules);
  const id = useId();
  return <>
    <div className={styles.group}>
      <div className={styles.fact}><h3>Token supply</h3><b>{compact(Number(memeAtomicSupply(draft.decimals)) / 10 ** draft.decimals)}</b></div>
      <Allocation parts={[["Curve", split.curve_bps], ["Pool", split.pool_bps], ["Blast", split.protocol_bps], ["Allocated", split.allocated_bps], ["Locked", split.unallocated_bps]]} />
      <div className={styles.allocationFields}>
        <Share form={form} path="curve_bps" label="Curve" />
        <Share form={form} path="pool_bps" label="Pool" />
        <Fixed label="Blast" scope="Supply" value={String(split.protocol_bps / 100)} />
        {split.allocated_bps > 0 && <Fixed label="Allocated" scope="Supply" value={String(split.allocated_bps / 100)} />}
        {split.unallocated_bps > 0 && <Fixed label="Locked" scope="Supply" value={String(split.unallocated_bps / 100)} />}
      </div>
      {draft.recipients.length > 0 && (launchFieldsLocked(form.state)
        ? keyedRecipients(draft.recipients).map(({ key, recipient }) => (
          <div className={styles.fact} key={key}><span>{recipient.address}</span><b>{pct(recipient.bps)}</b></div>
        ))
        : <RecipientRows color="var(--ink)" form={form} label="Saved allocation" list="recipients" />)}
      <CrErr message={shown(form, "recipients")} path="recipients" />
    </div>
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
      <div className={styles.fact}>{unit}<b>{figures ? compact(figures.poolQuote) : "—"}</b></div>
      <div className={styles.fact}>{draft.symbol || "Tokens"}<b>{figures ? compact(figures.poolTokens) : "—"}</b></div>
      <div className={styles.fact}>Pool FDV<b>{figures ? <>{compact(figures.pool)} <Unit symbol={unit} /></> : "—"}</b></div>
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
  return <AdvancedRow locked={false} name="Advanced" onToggle={() => launchStore.set({ advancedOpen: !advancedOpen })}
    open={advancedOpen} warning={problem ? "Check " + names[problem].toLowerCase() : undefined} value={value}>
    <UnderlineTabs<LaunchAdvancedRow> label="Advanced" tabs={tabs} names={names} tab={advancedTab}
      className={styles.tabs} onTab={advancedTab => launchStore.set({ advancedTab })} />
    <fieldset className={styles.settings} disabled={launchFieldsLocked(form.state)}>
      {advancedTab === "curve" && <Curve form={form} />}
      {advancedTab === "supply" && <Supply form={form} />}
      {advancedTab === "pool" && <Pool form={form} />}
    </fieldset>
  </AdvancedRow>;
}
