"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { Disclosure } from "#web/components/blast-ui/Disclosure.tsx";
import { CloseIcon, FunnelIcon, SearchIcon } from "#web/components/blast-ui/Icons.tsx";
import { Chip, ChipGroup } from "#web/components/blast-ui/kit/Chip.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitMenu, KitMenuPopup, KitMenuRadioGroup, KitMenuRadioItem, KitMenuTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { KitWindow, KitWindowPopup } from "#web/components/blast-ui/kit/KitWindow.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { decimalText } from "#web/lib/decimal-input.ts";
import { CLEAR, type Cohort, type Filters } from "./inspection.ts";
import { activeFilters, COHORTS, localTime, parseExact, periodFilter, PERIODS, RANGES, SIDES, type Period } from "./trade-filter-words.ts";
import { DEFAULT_TRADE_SIZE, TRADE_SIZES, tradeSizeLabel, type TradeSize } from "./trade-size.ts";
import { useInspection, type TradeView } from "./trade-view.ts";
import styles from "./TradeFilters.module.css";

type Who = Exclude<Cohort, "all">;

/** Whose trades this coin can be filtered to. A choice with nobody behind it is not offered. */
function cohortsOf({ audience, labels, filters }: TradeView): Who[] {
  const known: Readonly<Record<Who, boolean>> = {
    mine: audience.mine.size > 0, following: audience.following.size > 0, dev: audience.dev !== null,
    smart: audience.smart.size > 0, whale: labels.has("whale"), sniper: labels.has("sniper"),
  };
  return (Object.keys(COHORTS) as Who[]).filter(who => known[who] || filters.cohort === who);
}

const sideOptions = Object.entries(SIDES).map(([value, label]) => ({ value: value as Filters["side"], label }));
const sizeOptions = TRADE_SIZES.map(size => ({ value: String(size), label: tradeSizeLabel(size) }));
const periodOptions = Object.entries(PERIODS).map(([value, label]) => ({ value: value as Period, label }));

/**
 * The one row of filters over the trades: buys or sells, whose, how large, and one trader by name. Everything else is
 * behind the funnel. Whatever is on shows in the row and comes off with one press.
 */
export function TradeFilters({ active, narrow = false }: Readonly<{ active: boolean; /** Beside the chart: a phone's row. */ narrow?: boolean }>) {
  const view = useInspection();
  const phone = usePhoneLayout() || narrow;
  const row = useRef<HTMLDivElement>(null);
  const request = view?.request ?? 0;
  const last = useRef(0);
  useLayoutEffect(() => {
    if (!active || !request || request === last.current) return;
    last.current = request;
    row.current?.focus({ preventScroll: true });
    row.current?.scrollIntoView?.({ block: "nearest" });
  }, [active, request]);
  if (!view) return null;
  const { filters, apply } = view;
  const cohorts = cohortsOf(view);
  const inRow = phone ? cohorts.filter(who => who === "mine" || who === "following" || who === filters.cohort) : cohorts;
  const change = (patch: Partial<Filters>) => apply({ ...filters, ...patch });
  return <div ref={row} tabIndex={-1} role="group" aria-label="Filter trades" className={styles.row} data-narrow={phone || undefined} hidden={!active}>
    <div className={styles.choices}>
      <ChipGroup aria-label="Buys or sells" className={styles.group} options={sideOptions} value={filters.side} onValueChange={side => change({ side })} />
      {inRow.length > 0 && <span className={styles.rule} aria-hidden="true" />}
      {inRow.map(who => <Chip key={who} pressed={filters.cohort === who} title={COHORTS[who].explain}
        onClick={() => change({ cohort: filters.cohort === who ? "all" : who })}>{COHORTS[who].label}</Chip>)}
      {activeFilters(filters).map(({ key, words, clear }) => <Remove key={key} onRemove={() => change(clear)}>{words}</Remove>)}
      {phone && filters.find && <Remove onRemove={() => change({ find: "" })}>{filters.find}</Remove>}
      {phone && view.size !== DEFAULT_TRADE_SIZE && <Remove onRemove={() => view.setSize(DEFAULT_TRADE_SIZE)}>{tradeSizeLabel(view.size)}</Remove>}
    </div>
    <div className={styles.tools}>
      {!phone && <><SizeMenu view={view} /><FindTrader find={filters.find} onFind={find => change({ find })} /></>}
      <MoreFilters view={view} cohorts={cohorts} phone={phone} change={change} />
    </div>
  </div>;
}

/** A filter that is on, in its own words: a press takes it off. */
function Remove({ children, onRemove }: Readonly<{ children: string; onRemove: () => void }>) {
  return <Chip pressed aria-label={"Remove filter: " + children} onClick={onRemove}>{children}<CloseIcon size={12} /></Chip>;
}

function SizeMenu({ view }: Readonly<{ view: TradeView }>) {
  return <KitMenu>
    <KitMenuTrigger render={<DisclosureButton size="sm" variant={view.size === DEFAULT_TRADE_SIZE ? "ghost" : "secondary"}>{tradeSizeLabel(view.size)}</DisclosureButton>}
      aria-label={"Smallest trade: " + tradeSizeLabel(view.size)} />
    <KitMenuPopup aria-label="Smallest trade" placement="below-end">
      <KitMenuRadioGroup value={String(view.size)} onValueChange={size => view.setSize(Number(size) as TradeSize)}>
        {sizeOptions.map(({ value, label }) => <KitMenuRadioItem key={value} value={value}>{label}</KitMenuRadioItem>)}
      </KitMenuRadioGroup>
    </KitMenuPopup>
  </KitMenu>;
}

const FIND_DELAY_MS = 200;

/** Types now, filters a moment later: a list is not searched again for every letter. */
function useFind(find: string, onFind: (find: string) => void) {
  const [draft, setDraft] = useState({ of: find, text: find });
  // Cleared or changed from elsewhere: the field follows.
  if (draft.of !== find) setDraft({ of: find, text: find });
  const { text } = draft;
  useEffect(() => {
    if (text.trim() === find) return;
    const timer = setTimeout(() => onFind(text.trim()), FIND_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text, find, onFind]);
  return { value: text, onChange: (event: ChangeEvent<HTMLInputElement>) => setDraft({ of: find, text: event.currentTarget.value }) };
}

/** A magnifier that opens a field for a trader's name or address. The field stays while it filters. */
function FindTrader({ find, onFind }: Readonly<{ find: string; onFind: (find: string) => void }>) {
  const [open, setOpen] = useState(false);
  const field = useFind(find, onFind);
  if (!open && !find) return <IconButton size="sm" aria-label="Find a trader" title="Find a trader" onClick={() => setOpen(true)}><SearchIcon /></IconButton>;
  const close = () => { onFind(""); setOpen(false); };
  return <span className={styles.find}>
    <TextField size="sm" type="search" aria-label="Find a trader by name or address" placeholder="Name or 0x…" autoComplete="off" spellCheck={false}
      autoFocus={open} {...field} onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); close(); } }}
      onBlur={() => { if (!field.value.trim()) setOpen(false); }} />
    <IconButton size="sm" aria-label="Clear the search" onClick={close}><CloseIcon /></IconButton>
  </span>;
}

type SheetProps = Readonly<{ view: TradeView; cohorts: readonly Who[]; phone: boolean; change: (patch: Partial<Filters>) => void }>;

function MoreFilters({ view, cohorts, phone, change }: SheetProps) {
  const [open, setOpen] = useState(false);
  const { filters, size } = view;
  const on = filters !== CLEAR || size !== DEFAULT_TRADE_SIZE;
  return <>
    <IconButton size="sm" aria-label={on ? "Filters, some are on" : "Filters"} title="Filters" aria-haspopup="dialog" onClick={() => setOpen(true)}><FunnelIcon active={on} /></IconButton>
    <KitWindow open={open} onOpenChange={setOpen}><KitWindowPopup title="Filter trades">
      <div className={styles.sheet}>
        {phone && <Choice label="Trader"><FindField find={filters.find} onFind={find => change({ find })} /></Choice>}
        {cohorts.length > 0 && <Choice label="Who"><ChipGroup<Cohort> aria-label="Who" className={styles.chips} value={filters.cohort} onValueChange={cohort => change({ cohort })}
          options={[{ value: "all", label: "Everyone" }, ...cohorts.map(who => ({ value: who, label: COHORTS[who].label }))]} /></Choice>}
        <Choice label="Side"><ChipGroup aria-label="Side" className={styles.chips} options={sideOptions} value={filters.side} onValueChange={side => change({ side })} /></Choice>
        <Choice label="Trade size"><ChipGroup aria-label="Trade size" className={styles.chips} options={sizeOptions} value={String(size)} onValueChange={value => view.setSize(Number(value) as TradeSize)} /></Choice>
        <Choice label="When"><ChipGroup<Period> aria-label="When" className={styles.chips} options={periodOptions}
          value={filters.period ?? (filters.since === undefined && filters.until === undefined ? "any" : undefined)} onValueChange={period => change(periodFilter(period))} /></Choice>
        <Disclosure title="Exact amounts and times"><ExactForm view={view} done={() => setOpen(false)} /></Disclosure>
        <div className={styles.actions}>
          <KitButton disabled={!on} onClick={view.reset}>Clear filters</KitButton>
          <KitButton variant="primary" onClick={() => setOpen(false)}>Show trades</KitButton>
        </div>
      </div>
    </KitWindowPopup></KitWindow>
  </>;
}

function FindField({ find, onFind }: Readonly<{ find: string; onFind: (find: string) => void }>) {
  return <TextField type="search" aria-label="Find a trader by name or address" placeholder="Name or 0x…" autoComplete="off" spellCheck={false} {...useFind(find, onFind)} />;
}

function Choice({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return <div className={styles.choice}><span aria-hidden="true">{label}</span>{children}</div>;
}

/** Typed limits, for what the choices above do not say. */
function ExactForm({ view, done }: Readonly<{ view: TradeView; done: () => void }>) {
  const { filters, supply } = view;
  const id = useId();
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<Readonly<Record<string, string>>>({});
  const input = (name: string, initial = "", decimal = false) => ({
    name, value: draft[name] ?? initial,
    onChange(event: ChangeEvent<HTMLInputElement>) {
      const value = decimal ? decimalText(event) : event.currentTarget.value;
      setDraft(previous => ({ ...previous, [name]: value }));
    },
  });
  return <form className={styles.exact} action={data => {
    const result = parseExact(name => String(data.get(name) ?? "").trim(), filters);
    if (typeof result === "string") return setError(result);
    view.apply(result);
    done();
  }}>
    {RANGES.filter(([key]) => key !== "Cap" || supply || filters.minCap || filters.maxCap).map(([key, name]) => <fieldset key={key}><legend>{name}</legend>
      {(["min", "max"] as const).map(bound => <TextField key={bound} inputMode="decimal" maxLength={40} aria-label={name + ", " + (bound === "min" ? "smallest" : "largest")}
        placeholder={bound === "min" ? "Smallest" : "Largest"} {...input(bound + key, filters[`${bound}${key}`], true)} />)}
    </fieldset>)}
    <label htmlFor={id + "since"}>From, your time<TextField type="datetime-local" id={id + "since"} {...input("since", filters.period ? "" : localTime(filters.since))} /></label>
    <label htmlFor={id + "until"}>Until, your time<TextField type="datetime-local" id={id + "until"} {...input("until", localTime(filters.until))} /></label>
    {error && <span role="alert">{error}</span>}
    <KitButton type="submit">Apply amounts and times</KitButton>
  </form>;
}
