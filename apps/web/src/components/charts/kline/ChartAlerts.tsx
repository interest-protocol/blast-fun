import clsx from "clsx";
import type { Chart, OverlayCreate } from "klinecharts";
import { useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type MouseEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { PlusIcon } from "#web/components/blast-ui/Icons.tsx";
import { deltaDir, formatPercentChange } from "#web/components/blast-ui/kit/Delta.tsx";
import { FieldInput } from "#web/components/blast-ui/kit/Field.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { CloseIcon } from "#web/components/blast-ui/Icons.tsx";
import { useChartAbove } from "#web/components/launchpad/trade/chart-above.ts";
import { ALERT_STEPS, alertAt, alertAxisText, alertLevelText, alertValue, crosses, crossingKey, isSet, typedLevel, type AlertPlot } from "#web/components/social/price-alerts/price-alert-model.ts";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { usePortalContainer } from "#web/components/ui-libraries/portal.ts";
import { ALERT_REMOVE, BLAST_ALERT, type AlertLine, type AlertPaint } from "./alert-studies.ts";
import { AlertsOnChart, DrawnOnChart, type ChartAlertChoice } from "./chart-coin.ts";
import type { DrawingPointer } from "./chart-mouse.ts";
import { signal, useSignal, type Signal } from "./signal.ts";
import styles from "./ChartAlerts.module.css";

const GROUP = "blast-price-alerts";
const PANE = "candle_pane";
const DRAFT = "blast-price-alert-draft";
/** The server reads a coin's trades within seconds of them. */
const READ_AFTER_MS = 6_000;

type AlertsProps = Readonly<{
  chart: RefObject<Chart | null>; pointer: DrawingPointer;
  plot: AlertPlot;
  /** The price now on the plot's axis; null while it is not known, and then no alert can be set. */
  now: number | null;
  /** The first candle, where a line across the whole plot is pinned. */
  anchor: number | undefined;
  /** Where a tap put the line: the axis makes room for it. */
  reach: Signal<number | null>;
  theme: string; touch: boolean; paint: () => AlertPaint | null;
}>;
/** `now` and `anchor` are the last ones known; `live` while that is what they still are. */
type LayerProps = Omit<AlertsProps, "now" | "anchor"> & Readonly<{
  choice: ChartAlertChoice; now: number; anchor: number; live: boolean;
  /** The line being set, and the one of every other scale it was set on while the panel is open. */
  draft: Signal<Draft | null>; places: RefObject<Map<string, Draft>>;
  /** The alerts with a change on its way: they hold still, and take no other one. `NEW` is one that is not set yet. */
  busy: ReadonlySet<string>; change: (id: string, work: () => Promise<boolean>) => Promise<boolean>;
}>;
const NEW = "new";

/**
 * The line being set. `step`: the percentage that put it there, until it is dragged; `level`: the digits typed for it.
 * `moves`: the set alert that it is the new place of. `sent`: on its way to the server, and it holds still.
 */
type Draft = Readonly<{ value: number; step: number | null; level?: string; moves?: string; sent?: boolean }>;

/** The viewer's price alerts on the coin's chart: their lines, the button that follows the pointer, and the panel that sets one. */
export function ChartAlerts(props: AlertsProps) {
  const choice = useContext(AlertsOnChart);
  return choice && <CoinAlerts key={choice.coin} {...props} choice={choice} />;
}

const scaleOf = ({ dollar, quote, marketCap }: AlertPlot) => `${dollar} ${quote} ${marketCap}`;

/** A price that is missing for a moment leaves the lines, and the one being set, where they are. */
function CoinAlerts({ now, anchor, ...props }: AlertsProps & Readonly<{ choice: ChartAlertChoice }>) {
  const { open, alerts } = props.choice;
  const [draft] = useState(() => signal<Draft | null>(null));
  const places = useRef(new Map<string, Draft>());
  useEffect(() => { if (!open) places.current.clear(); }, [open]);
  const changes = useChanges();
  const scale = scaleOf(props.plot);
  const [known, setKnown] = useState<Readonly<{ now: number; anchor: number; scale: string }> | null>(null);
  const live = now !== null && now > 0 && anchor !== undefined;
  // Nothing to keep in place, nothing to remember: most charts have no alert.
  if (live && (open || alerts.length > 0) && (known?.now !== now || known.anchor !== anchor || known.scale !== scale)) setKnown({ now, anchor, scale });
  const at = live ? { now, anchor } : known?.scale === scale ? known : null;
  return at && <AlertLayer {...props} {...changes} draft={draft} places={places} now={at.now} anchor={at.anchor} live={live} />;
}

/** One change of an alert at a time: what is asked of one that has a change on its way is not done. */
function useChanges(): Pick<LayerProps, "busy" | "change"> {
  const under = useRef(new Set<string>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const change = (id: string, work: () => Promise<boolean>) => {
    const { current } = under;
    if (current.has(id)) return Promise.resolve(false);
    current.add(id);
    setBusy(new Set(current));
    return work().finally(() => {
      current.delete(id);
      setBusy(new Set(current));
    });
  };
  return { busy, change };
}

function AlertLayer(props: LayerProps) {
  const { choice, touch } = props;
  const drawing = useContext(DrawnOnChart);
  useAlertLines(props);
  useCrossings(props);
  return <>
    {!touch && !choice.open && !drawing?.tool && <AlertHere {...props} />}
    {choice.open && (touch ? <PhoneAlertPanel {...props} /> : <AlertPanel {...props} className={styles.window} />)}
  </>;
}

/** Draws the lines after the chart exists, and moves one where the viewer lets it go. */
function useAlertLines({ chart, pointer, plot, now, anchor, theme, touch, paint, choice, draft, busy, change }: LayerProps) {
  /** The line under a press. The chart's own copy leads until it is let go, and until the server has the new place. */
  const held = useRef<{ id: string; moved: boolean } | null>(null);
  const [putBack, setPutBack] = useState(0);
  const lines = choice.alerts.flatMap((alert) => {
    const value = alertValue(alert, plot);
    return value !== null && value > 0 ? [{ id: alert.alert_id, value, level: alertAxisText(alert, value, plot) }] : [];
  });
  const said = JSON.stringify(lines);
  const levelAt = (value: number) => {
    const put = alertAt(value, now, plot, choice.coin);
    return put && alertLevelText(put, plot.quoteSymbol);
  };
  const placedText = ({ value, level }: Draft) => {
    const put = alertAt(value, now, plot, choice.coin, level);
    return put && alertLevelText(put, plot.quoteSymbol);
  };
  const letGo = async (id: string, value?: number) => {
    const press = held.current;
    held.current = null;
    pointer.release();
    if (id === DRAFT || !press?.moved) return;
    const put = value === undefined ? null : alertAt(value, now, plot, choice.coin);
    if (put && !isSet(choice.alerts, put, id)) await change(id, () => choice.save(id, put));
    setPutBack((times) => times + 1);
  };
  const started = useEffectEvent((id: string) => {
    pointer.hold();
    held.current = { id, moved: false };
  });
  const moving = useEffectEvent((id: string, value?: number) => {
    if (held.current) held.current.moved = true;
    if (value === undefined || !(value > 0)) return;
    if (id === DRAFT) draft.set({ value, step: null, moves: draft.get()?.moves });
    chart.current?.overrideOverlay({ id, extendData: { level: levelAt(value) ?? "" } });
  });
  const ended = useEffectEvent((id: string, value?: number) => { void letGo(id, value); });
  const removed = useEffectEvent((id: string) => { void change(id, () => choice.remove(id)); });
  const draw = useEffectEvent((id: string, value: number, line: AlertLine) => {
    const current = chart.current;
    if (!current || held.current?.id === id) return;
    const drawn = current.getOverlays({ id }).length > 0;
    // It stands where it was let go until the server has answered.
    if (drawn && busy.has(id)) return void current.overrideOverlay({ id, lock: true });
    const overlay: OverlayCreate = {
      name: BLAST_ALERT, id, groupId: GROUP, paneId: PANE, extendData: line, points: [{ timestamp: anchor, value }], lock: busy.has(id) || (line.draft ? draft.get()?.sent === true : touch), zLevel: line.draft ? 2 : 1,
      onPressedMoveStart: (event) => started(event.overlay.id),
      onPressedMoving: ({ overlay: line }) => moving(line.id, line.points[0]?.value),
      onPressedMoveEnd: ({ overlay: line }) => ended(line.id, line.points[0]?.value),
      onClick: (event) => { if (event.figure?.key === ALERT_REMOVE) removed(event.overlay.id); },
      onRightClick: (event) => { event.preventDefault?.(); },
    };
    if (drawn) current.overrideOverlay(overlay);
    else current.createOverlay(overlay);
  });
  const drawAll = useEffectEvent(() => {
    const colors = paint(), current = chart.current;
    if (!colors || !current) return;
    const placed = draft.get();
    const gone = new Set(current.getOverlays({ groupId: GROUP }).map(({ id }) => id));
    for (const { id, value, level } of lines) {
      if (id === placed?.moves) continue;
      gone.delete(id);
      draw(id, value, { ...colors, level, draft: false, touch });
    }
    if (placed) {
      gone.delete(DRAFT);
      draw(DRAFT, placed.value, { ...colors, level: placedText(placed) ?? "", draft: true, touch });
    }
    for (const id of gone) current.removeOverlay({ id });
  });
  const { dollar, quote, coins, marketCap } = plot;
  const waiting = [...busy].join(" ");
  useEffect(() => {
    // react-doctor-disable-next-line react-doctor/no-pass-data-to-parent -- It draws on the chart's canvas. No parent keeps any of it.
    drawAll();
    return draft.subscribe(() => drawAll());
  }, [draft, said, anchor, theme, touch, dollar, quote, coins, marketCap, putBack, waiting]);
  useEffect(() => pointer.onBreakOff(() => {
    held.current = null;
    setPutBack((times) => times + 1);
  }), [pointer]);
  // The chart may be gone first, and takes its lines along.
  useEffect(() => {
    const drawn = chart.current;
    const still = () => chart.current === drawn;
    return () => { if (still()) drawn?.removeOverlay({ groupId: GROUP }); };
  }, [chart]);
}

/** When this chart sees a trade meet a line, the list is read again as soon as the server can know. */
function useCrossings({ choice, plot, now }: LayerProps) {
  const before = useRef(now);
  const told = useRef(new Set<string>());
  const timers = useRef(new Set<number>());
  const { marketCap, dollar, quote } = plot;
  const unit = `${marketCap} ${dollar} ${quote}`;
  const unitBefore = useRef(unit);
  const look = useEffectEvent((from: number, to: number) => {
    const met = choice.alerts.filter((alert) => {
      const value = alertValue(alert, plot);
      return value !== null && !told.current.has(crossingKey(alert)) && crosses(alert, value, from, to);
    });
    if (!met.length) return;
    for (const alert of met) told.current.add(crossingKey(alert));
    const timer = window.setTimeout(() => {
      timers.current.delete(timer);
      choice.read();
    }, READ_AFTER_MS);
    timers.current.add(timer);
  });
  useEffect(() => {
    // Another unit is another number for the same price.
    if (unitBefore.current === unit) look(before.current, now);
    unitBefore.current = unit;
    before.current = now;
  }, [now, unit]);
  useEffect(() => {
    const waiting = timers.current;
    return () => { for (const timer of waiting) window.clearTimeout(timer); };
  }, []);
}

/** The value on the plot's axis at this height on the screen; null beside the plot. */
function valueAt(chart: Chart | null, clientY: number, pane = chart?.getDom(PANE, "main")?.getBoundingClientRect()): number | null {
  const y = pane && clientY - pane.top;
  if (!chart || !pane || y === undefined || y < 0 || y > pane.height) return null;
  const value = [chart.convertFromPixel([{ y }], { paneId: PANE })].flat()[0]?.value;
  return value !== undefined && value > 0 ? value : null;
}

/** A + beside the price axis at the pointer's height: one press sets an alert there. The bell does the same from the keyboard. Not with a drawing tool in hand, whose presses are the plot's. */
function AlertHere({ chart, plot, now, choice, live, change }: LayerProps) {
  const button = useRef<HTMLDivElement>(null);
  /** The height on the screen that it stands at. */
  const at = useRef<number | null>(null);
  useEffect(() => {
    const element = button.current, stage = element?.parentElement;
    if (!element || !stage) return;
    const hide = () => { element.hidden = true; };
    const move = (event: PointerEvent) => {
      // A press on the button itself keeps it there for the click.
      if (event.buttons && event.target instanceof Node && element.contains(event.target)) return;
      const pane = chart.current?.getDom(PANE, "main")?.getBoundingClientRect();
      if (!pane || event.pointerType === "touch" || event.buttons || valueAt(chart.current, event.clientY, pane) === null) return hide();
      const { left, top } = stage.getBoundingClientRect();
      at.current = event.clientY;
      element.hidden = false;
      element.style.transform = `translate(${Math.round(pane.right - left)}px, ${Math.round(event.clientY - top)}px) translate(-100%, -50%)`;
    };
    stage.addEventListener("pointermove", move);
    stage.addEventListener("pointerleave", hide);
    stage.addEventListener("pointerdown", move);
    return () => {
      stage.removeEventListener("pointermove", move);
      stage.removeEventListener("pointerleave", hide);
      stage.removeEventListener("pointerdown", move);
    };
  }, [chart]);
  const set = (event: MouseEvent) => {
    // The scale can have moved under a pointer that rests, so the amount is the one that stands there now.
    const value = at.current === null || !live ? null : valueAt(chart.current, at.current);
    const put = value === null ? null : alertAt(value, now, plot, choice.coin);
    // The second click of a double one, and one where the same alert stands, set nothing.
    if (put && event.detail <= 1 && !isSet(choice.alerts, put)) void change(NEW, () => choice.save(crypto.randomUUID(), put));
  };
  return <div ref={button} className={styles.here} hidden>
    <IconButton size="xs" square tabIndex={-1} title="Set a price alert here" aria-label="Set a price alert here" onClick={set}><PlusIcon /></IconButton>
  </div>;
}

/** On a phone the panel stands over the foot of the page and the chart in the room above it, where the line can be dragged. */
function PhoneAlertPanel(props: LayerProps) {
  const container = usePortalContainer();
  const [sheet, setSheet] = useState<HTMLElement | null>(null);
  useChartAbove(sheet, sheet !== null);
  // The page behind holds still: a finger beside the line would scroll the chart away from it.
  useLayoutEffect(() => {
    const { style } = document.documentElement, was = style.overflow;
    style.overflow = "hidden";
    return () => { style.overflow = was; };
  }, []);
  return container && createPortal(<div className={styles.layer}><AlertPanel {...props} className={styles.sheet} onMount={setSheet} /></div>, container);
}

/** Takes the focus while the panel is open, and gives it back to what opened it, or to the bell when that is gone. */
function usePanelFocus(panel: RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    const from = document.activeElement;
    panel.current?.focus({ preventScroll: true });
    return () => {
      const back = from instanceof HTMLElement && from !== document.body && from.isConnected ? from : document.querySelector<HTMLElement>("[data-alert-bell]");
      back?.focus({ preventScroll: true });
    };
  }, [panel]);
  const onEscape = useEffectEvent(close);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector("[role=menu]")) return;
      event.preventDefault();
      event.stopPropagation();
      onEscape();
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, []);
}

/** The line that the panel sets: 5% above the price until it is placed. Each scale keeps its own, so a look at another one loses nothing. */
function useDraft({ plot, now, reach, draft, places: kept }: LayerProps, sending: RefObject<boolean>) {
  const place = (next: Draft) => {
    draft.set(next);
    reach.set(next.value);
  };
  const step = (percent: number) => place({ value: now * (1 + percent / 100), step: percent, moves: draft.get()?.moves });
  const begin = useEffectEvent((scale: string) => {
    const was = kept.current.get(scale);
    if (was) place({ ...was, sent: sending.current });
    else step(5);
  });
  const scale = scaleOf(plot);
  useLayoutEffect(() => {
    const places = kept.current;
    begin(scale);
    return () => {
      const last = draft.get();
      if (last) places.set(scale, last);
      draft.set(null);
      reach.set(null);
    };
  }, [draft, reach, scale, kept]);
  return { place, step };
}

/** What is written for the amount until the line goes elsewhere. `level`: the one it stood at when nothing could be read from the words. */
type Written = Readonly<{ text: string; level: string }>;

/** The amount in digits: from the keyboard a line stands anywhere, not only where a percentage puts it. */
function useWritten(level: string, onLevel: (level: string) => void) {
  const [written, setWritten] = useState<Written | null>(null);
  const shown = written && (typedLevel(written.text) ?? written.level) === level ? written.text : null;
  return {
    text: shown ?? level,
    /** Words that say no amount: nothing is set until they do, or the line is put elsewhere. */
    wrong: shown !== null && typedLevel(shown) === null,
    write: (text: string) => {
      setWritten({ text, level });
      const next = typedLevel(text);
      if (next !== null) onLevel(next);
    },
    clear: () => setWritten(null),
  };
}

/** What the panel sets, and the one press that sends it. */
function usePlacedAlert(props: LayerProps) {
  const { choice, plot, now, live, draft, busy, change } = props;
  const placed = useSignal(draft);
  /** From the press until the server answered, on every scale. */
  const sending = useRef(false);
  const { place, step } = useDraft(props, sending);
  const [id] = useState(() => crypto.randomUUID());
  const put = placed && alertAt(placed.value, now, plot, choice.coin, placed.level);
  const sent = placed?.sent === true;
  const moves = placed?.moves;
  const field = useWritten(put?.level ?? "", (level) => place({ value: Number(level), step: null, level, moves }));
  const again = put !== null && isSet(choice.alerts, put, moves);
  const ready = put !== null && !again && !field.wrong && !sent && live && !busy.has(moves ?? NEW);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);
  const save = () => {
    if (!ready || sending.current) return;
    sending.current = true;
    draft.set({ ...placed!, sent: true });
    void change(moves ?? NEW, () => choice.save(moves ?? id, put)).then((set) => {
      sending.current = false;
      // Closed meanwhile, and maybe open again for another one: this answer is not about that.
      if (!open.current) return;
      if (set) return choice.setOpen(false);
      const still = draft.get();
      if (still) draft.set({ ...still, sent: false });
    });
  };
  const button = sent ? "Setting" : again ? "Already set" : moves ? "Move alert" : "Set alert";
  return { placed, put, sent, moves, field, ready, button, save, place, step };
}

function AlertPanel({ className, onMount, ...props }: LayerProps & Readonly<{ className?: string; onMount?: (panel: HTMLElement | null) => void }>) {
  const { choice, plot, now, touch, draft, change } = props;
  const { placed, put, sent, moves, field, ready, button, save, place, step } = usePlacedAlert(props);
  const panel = useRef<HTMLElement>(null);
  usePanelFocus(panel, () => choice.setOpen(false));
  const percent = placed ? (placed.value / now - 1) * 100 : 0;
  const remove = (alertId: string) => {
    if (alertId === moves && placed) draft.set({ ...placed, moves: undefined });
    // Its row goes, and the button that was pressed with it.
    void change(alertId, () => choice.remove(alertId)).then((gone) => { if (gone) panel.current?.focus({ preventScroll: true }); });
  };
  // react-doctor-disable-next-line react-doctor/prefer-html-dialog -- It is not modal: the line on the chart beside it is dragged while it is open.
  return <section ref={(element) => { panel.current = element; onMount?.(element); }} role="dialog" aria-label="Price alert" tabIndex={-1} className={clsx(styles.panel, className)} data-alert-panel="">
    <header className={styles.head}>
      <h2 className={styles.title} aria-live="polite">{moves ? "Move the alert to" : "Alert me at"} {put ? alertLevelText(put, plot.quoteSymbol) : "…"}</h2>
      <span className={styles.change} data-dir={deltaDir(percent)}>{formatPercentChange(percent)}</span>
      <IconButton tone="muted" title="Close" aria-label="Close" onClick={() => choice.setOpen(false)}><CloseIcon /></IconButton>
    </header>
    <div className={styles.steps} role="group" aria-label="From the price now">
      {ALERT_STEPS.map((by) => <KitButton key={by} aria-pressed={placed?.step === by} variant={placed?.step === by ? "ink" : "default"} disabled={sent} onClick={() => { field.clear(); step(by); }}>{by < 0 ? "−" : "+"}{Math.abs(by)}%</KitButton>)}
    </div>
    {!touch && <FieldInput size="md" num inputMode="decimal" autoComplete="off" aria-label={plot.marketCap ? "Market cap in dollars" : `Price in ${plot.dollar ? "dollars" : plot.quoteSymbol}`}
      aria-invalid={field.wrong || undefined} disabled={sent} value={field.text} {...decimalFieldProps(field.write, { filter: true })}
      onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); save(); } }} />}
    <KitButton variant="primary" size="lg" block disabled={!ready} onClick={save}>{button}</KitButton>
    <p className={styles.note}>Drag the line or tap an amount. Shows on Blast.</p>
    {choice.alerts.length > 0 && <AlertList {...props} sent={sent} remove={remove} move={(alertId, value) => {
      field.clear();
      place({ value, step: null, moves: alertId });
      panel.current?.focus({ preventScroll: true });
    }} />}
  </section>;
}

/** The alerts that wait on the coin, at the amount their lines stand at. One that was set at another figure, before coins were burned or unlocked, says so. */
function AlertList({ choice, plot, busy, sent, move, remove }: LayerProps & Readonly<{ sent: boolean; move: (alertId: string, value: number) => void; remove: (alertId: string) => void }>) {
  return <ul className={styles.list} aria-label="Your alerts on this coin">
    {choice.alerts.map((alert) => {
      const value = alertValue(alert, plot), set = alertLevelText(alert, alert.coin.quote_symbol);
      const level = value === null ? set : alertAxisText(alert, value, plot);
      return <li key={alert.alert_id}>
        <span>{level}{level !== set && <small className={styles.was}> Set at {set}</small>}</span>
        {alert.trades_lost && <small>Possibly missed</small>}
        {value !== null && <KitButton variant="text" size="sm" disabled={sent || busy.has(alert.alert_id)} aria-label={`Move the alert at ${level}`} onClick={() => move(alert.alert_id, value)}>Move</KitButton>}
        <KitButton variant="text" size="sm" disabled={sent || busy.has(alert.alert_id)} aria-label={`Remove the alert at ${level}`} onClick={() => remove(alert.alert_id)}>Remove</KitButton>
      </li>;
    })}
  </ul>;
}
