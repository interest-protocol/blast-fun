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
import { ALERT_STEPS, alertAt, alertAxisText, alertLevelText, alertValue, crosses, crossingKey, typedLevel, type AlertPlot } from "#web/components/social/price-alerts/price-alert-model.ts";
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
type LayerProps = Omit<AlertsProps, "now" | "anchor"> & Readonly<{ choice: ChartAlertChoice; now: number; anchor: number; live: boolean }>;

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
  const scale = scaleOf(props.plot);
  const [known, setKnown] = useState<Readonly<{ now: number; anchor: number; scale: string }> | null>(null);
  const live = now !== null && now > 0 && anchor !== undefined;
  if (live && (known?.now !== now || known.anchor !== anchor || known.scale !== scale)) setKnown({ now, anchor, scale });
  const at = live ? { now, anchor } : known?.scale === scale ? known : null;
  return at && <AlertLayer {...props} now={at.now} anchor={at.anchor} live={live} />;
}

function AlertLayer(props: LayerProps) {
  const { choice, touch } = props;
  const drawing = useContext(DrawnOnChart);
  const [draft] = useState(() => signal<Draft | null>(null));
  useAlertLines(props, draft);
  useCrossings(props);
  return <>
    {!touch && !choice.open && !drawing?.tool && <AlertHere {...props} />}
    {choice.open && (touch ? <PhoneAlertPanel {...props} draft={draft} /> : <AlertPanel {...props} draft={draft} className={styles.window} />)}
  </>;
}

/** Draws the lines after the chart exists, and moves one where the viewer lets it go. */
function useAlertLines({ chart, pointer, plot, now, anchor, theme, touch, paint, choice }: LayerProps, draft: Signal<Draft | null>) {
  /** The line under a press. The chart's own copy leads until it is let go, and until the server has the new place. */
  const held = useRef<{ id: string; moved: boolean } | null>(null);
  /** The set lines whose new place is on its way, each with how many moves are. */
  const saving = useRef(new Map<string, number>());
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
    if (put) {
      const { current: ways } = saving;
      ways.set(id, (ways.get(id) ?? 0) + 1);
      await choice.save(id, put);
      const left = ways.get(id)! - 1;
      if (left) ways.set(id, left);
      else ways.delete(id);
    }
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
  const removed = useEffectEvent((id: string) => { void choice.remove(id); });
  const draw = useEffectEvent((id: string, value: number, line: AlertLine) => {
    const current = chart.current;
    if (!current || held.current?.id === id || saving.current.has(id)) return;
    const overlay: OverlayCreate = {
      name: BLAST_ALERT, id, groupId: GROUP, paneId: PANE, extendData: line, points: [{ timestamp: anchor, value }], lock: line.draft ? draft.get()?.sent === true : touch, zLevel: line.draft ? 2 : 1,
      onPressedMoveStart: (event) => started(event.overlay.id),
      onPressedMoving: ({ overlay: line }) => moving(line.id, line.points[0]?.value),
      onPressedMoveEnd: ({ overlay: line }) => ended(line.id, line.points[0]?.value),
      onClick: (event) => { if (event.figure?.key === ALERT_REMOVE) removed(event.overlay.id); },
      onRightClick: (event) => { event.preventDefault?.(); },
    };
    if (current.getOverlays({ id }).length) current.overrideOverlay(overlay);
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
  useEffect(() => {
    // react-doctor-disable-next-line react-doctor/no-pass-data-to-parent -- It draws on the chart's canvas. No parent keeps any of it.
    drawAll();
    return draft.subscribe(() => drawAll());
  }, [draft, said, anchor, theme, touch, dollar, quote, coins, marketCap, putBack]);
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
function valueAt(chart: Chart | null, clientY: number): number | null {
  const pane = chart?.getDom(PANE, "main")?.getBoundingClientRect();
  const y = pane && clientY - pane.top;
  if (!chart || !pane || y === undefined || y < 0 || y > pane.height) return null;
  const value = [chart.convertFromPixel([{ y }], { paneId: PANE })].flat()[0]?.value;
  return value !== undefined && value > 0 ? value : null;
}

/** A + beside the price axis at the pointer's height: one press sets an alert there. The bell does the same from the keyboard. Not with a drawing tool in hand, whose presses are the plot's. */
function AlertHere({ chart, plot, now, choice, live }: LayerProps) {
  const button = useRef<HTMLDivElement>(null);
  /** The height on the screen that it stands at. */
  const at = useRef<number | null>(null);
  const saving = useRef(false);
  useEffect(() => {
    const element = button.current, stage = element?.parentElement;
    if (!element || !stage) return;
    const hide = () => { element.hidden = true; };
    const move = (event: PointerEvent) => {
      // A press on the button itself keeps it there for the click.
      if (event.buttons && event.target instanceof Node && element.contains(event.target)) return;
      const pane = chart.current?.getDom(PANE, "main")?.getBoundingClientRect();
      if (!pane || event.pointerType === "touch" || event.buttons || valueAt(chart.current, event.clientY) === null) return hide();
      at.current = event.clientY;
      element.hidden = false;
      element.style.transform = `translate(${Math.round(pane.right - stage.getBoundingClientRect().left)}px, ${Math.round(event.clientY - stage.getBoundingClientRect().top)}px) translate(-100%, -50%)`;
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
    if (!put || saving.current || event.detail > 1 || choice.alerts.some(({ unit, level }) => unit === put.unit && level === put.level)) return;
    saving.current = true;
    void choice.save(crypto.randomUUID(), put).finally(() => { saving.current = false; });
  };
  return <div ref={button} className={styles.here} hidden>
    <IconButton size="xs" square tabIndex={-1} title="Set a price alert here" aria-label="Set a price alert here" onClick={set}><PlusIcon /></IconButton>
  </div>;
}

/** On a phone the panel stands over the foot of the page and the chart in the room above it, where the line can be dragged. */
function PhoneAlertPanel(props: LayerProps & Readonly<{ draft: Signal<Draft | null> }>) {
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
function useDraft({ plot, now, reach, draft }: LayerProps & Readonly<{ draft: Signal<Draft | null> }>) {
  const kept = useRef(new Map<string, Draft>());
  const place = (next: Draft) => {
    draft.set(next);
    reach.set(next.value);
  };
  const step = (percent: number) => place({ value: now * (1 + percent / 100), step: percent, moves: draft.get()?.moves });
  const begin = useEffectEvent((scale: string) => {
    const was = kept.current.get(scale);
    if (was) place(was);
    else step(5);
  });
  const scale = scaleOf(plot);
  useLayoutEffect(() => {
    const places = kept.current;
    begin(scale);
    return () => {
      const last = draft.get();
      if (last) places.set(scale, { ...last, sent: false });
      draft.set(null);
      reach.set(null);
    };
  }, [draft, reach, scale]);
  return { place, step };
}

/** The amount in digits: from the keyboard a line stands anywhere, not only where a percentage puts it. */
function LevelField({ level, label, disabled, onLevel, onEnter }: Readonly<{ level: string; label: string; disabled: boolean; onLevel: (level: string) => void; onEnter: () => void }>) {
  const [typed, setTyped] = useState<string | null>(null);
  const wrong = typed !== null && typedLevel(typed) === null;
  return <FieldInput size="md" num inputMode="decimal" autoComplete="off" aria-label={label} aria-invalid={wrong || undefined} disabled={disabled} value={typed ?? level}
    {...decimalFieldProps((text) => {
      setTyped(text);
      const next = typedLevel(text);
      if (next !== null) onLevel(next);
    }, { filter: true })}
    onBlur={() => setTyped(null)}
    onKeyDown={(event) => { if (event.key === "Enter" && !wrong) { event.preventDefault(); onEnter(); } }} />;
}

function AlertPanel({ className, onMount, ...props }: LayerProps & Readonly<{ draft: Signal<Draft | null>; className?: string; onMount?: (panel: HTMLElement | null) => void }>) {
  const { choice, plot, now, live, touch, draft } = props;
  const placed = useSignal(draft);
  const { place, step } = useDraft(props);
  const [id] = useState(() => crypto.randomUUID());
  const panel = useRef<HTMLElement>(null);
  usePanelFocus(panel, () => choice.setOpen(false));
  const put = placed && alertAt(placed.value, now, plot, choice.coin, placed.level);
  const change = placed ? (placed.value / now - 1) * 100 : 0;
  const sent = placed?.sent === true;
  const moves = placed?.moves;
  const save = () => {
    if (!put || !placed || sent || !live) return;
    draft.set({ ...placed, sent: true });
    void choice.save(moves ?? id, put).then((set) => {
      if (set) return choice.setOpen(false);
      const still = draft.get();
      if (still) draft.set({ ...still, sent: false });
    });
  };
  const remove = (alertId: string) => {
    if (alertId === moves && placed) draft.set({ ...placed, moves: undefined });
    // Its row goes, and the button that was pressed with it.
    void choice.remove(alertId).then((gone) => { if (gone) panel.current?.focus({ preventScroll: true }); });
  };
  // react-doctor-disable-next-line react-doctor/prefer-html-dialog -- It is not modal: the line on the chart beside it is dragged while it is open.
  return <section ref={(element) => { panel.current = element; onMount?.(element); }} role="dialog" aria-label="Price alert" tabIndex={-1} className={clsx(styles.panel, className)} data-alert-panel="">
    <header className={styles.head}>
      <h2 className={styles.title} aria-live="polite">{moves ? "Move the alert to" : "Alert me at"} {put ? alertLevelText(put, plot.quoteSymbol) : "…"}</h2>
      <span className={styles.change} data-dir={deltaDir(change)}>{formatPercentChange(change)}</span>
      <IconButton tone="muted" title="Close" aria-label="Close" onClick={() => choice.setOpen(false)}><CloseIcon /></IconButton>
    </header>
    <div className={styles.steps} role="group" aria-label="From the price now">
      {ALERT_STEPS.map((percent) => <KitButton key={percent} aria-pressed={placed?.step === percent} variant={placed?.step === percent ? "ink" : "default"} disabled={sent} onClick={() => step(percent)}>{percent < 0 ? "−" : "+"}{Math.abs(percent)}%</KitButton>)}
    </div>
    {!touch && <LevelField level={put?.level ?? ""} label={plot.marketCap ? "Market cap in dollars" : `Price in ${plot.dollar ? "dollars" : plot.quoteSymbol}`} disabled={sent} onLevel={(level) => place({ value: Number(level), step: null, level, moves })} onEnter={save} />}
    <KitButton variant="primary" size="lg" block disabled={!put || sent || !live} onClick={save}>{sent ? "Setting" : moves ? "Move alert" : "Set alert"}</KitButton>
    <p className={styles.note}>Drag the line or tap an amount. Shows on Blast.</p>
    {choice.alerts.length > 0 && <AlertList {...props} busy={sent} remove={remove} move={(alertId, value) => {
      place({ value, step: null, moves: alertId });
      panel.current?.focus({ preventScroll: true });
    }} />}
  </section>;
}

/** The alerts that wait on the coin, at the amount their lines stand at. One that was set at another figure, before coins were burned or unlocked, says so. */
function AlertList({ choice, plot, busy, move, remove }: LayerProps & Readonly<{ busy: boolean; move: (alertId: string, value: number) => void; remove: (alertId: string) => void }>) {
  return <ul className={styles.list} aria-label="Your alerts on this coin">
    {choice.alerts.map((alert) => {
      const value = alertValue(alert, plot), set = alertLevelText(alert, alert.coin.quote_symbol);
      const level = value === null ? set : alertAxisText(alert, value, plot);
      return <li key={alert.alert_id}>
        <span>{level}{level !== set && <small className={styles.was}> Set at {set}</small>}</span>
        {alert.trades_lost && <small>Possibly missed</small>}
        {value !== null && <KitButton variant="text" size="sm" disabled={busy} aria-label={`Move the alert at ${level}`} onClick={() => move(alert.alert_id, value)}>Move</KitButton>}
        <KitButton variant="text" size="sm" disabled={busy} aria-label={`Remove the alert at ${level}`} onClick={() => remove(alert.alert_id)}>Remove</KitButton>
      </li>;
    })}
  </ul>;
}
