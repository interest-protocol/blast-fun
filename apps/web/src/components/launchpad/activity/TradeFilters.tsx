"use client";

import { useId, useLayoutEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { FilterChoices, FilterRow, FilterRule, FindPerson, PickMenu, RemoveFilter, useFind } from "#web/components/blast-ui/blocks/coin/FilterRow.tsx";
import { Disclosure } from "#web/components/blast-ui/Disclosure.tsx";
import { FunnelIcon } from "#web/components/blast-ui/Icons.tsx";
import { Chip, ChipGroup } from "#web/components/blast-ui/kit/Chip.tsx";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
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
  return <FilterRow ref={row} label="Filter trades" narrow={phone} hidden={!active} tools={<>
      {!phone && <><PickMenu label="Smallest trade" options={sizeOptions} value={String(view.size)} on={view.size !== DEFAULT_TRADE_SIZE} onPick={size => view.setSize(Number(size) as TradeSize)} /><FindPerson label="Find a trader" find={filters.find} onFind={find => change({ find })} /></>}
      <MoreFilters view={view} cohorts={cohorts} phone={phone} change={change} />
    </>}>
      <FilterChoices label="Buys or sells" options={sideOptions} value={filters.side} onPick={side => change({ side })} />
      {inRow.length > 0 && <FilterRule />}
      {inRow.map(who => <Chip key={who} pressed={filters.cohort === who} title={COHORTS[who].explain}
        onClick={() => change({ cohort: filters.cohort === who ? "all" : who })}>{COHORTS[who].label}</Chip>)}
      {activeFilters(filters).map(({ key, words, clear }) => <RemoveFilter key={key} onRemove={() => change(clear)}>{words}</RemoveFilter>)}
      {phone && filters.find && <RemoveFilter onRemove={() => change({ find: "" })}>{filters.find}</RemoveFilter>}
      {phone && view.size !== DEFAULT_TRADE_SIZE && <RemoveFilter onRemove={() => view.setSize(DEFAULT_TRADE_SIZE)}>{tradeSizeLabel(view.size)}</RemoveFilter>}
  </FilterRow>;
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
