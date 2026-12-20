"use client";

import { useEffect, useId, useRef, useState } from "react";
import { pnlPaint } from "#web/components/blast-ui/artwork-colors.ts";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { RangeSlider } from "#web/components/blast-ui/kit/RangeSlider.tsx";
import { PauseIcon, PlayIcon, ReplayIcon } from "#web/components/blast-ui/Icons.tsx";
import { cardAvatarSources } from "../../avatar-source.ts";
import { useAvatarImage } from "../../use-avatar-image.ts";
import { fontCss } from "../../social-card-fonts.ts";
import { LOCKUP } from "./pnl-art.ts";
import { fitText, width } from "./pnl-card.ts";
import { smooth } from "./pnl-chart.ts";
import { replayFrame, valueAt, type PnlReplay, type ReplayFrame, type ReplayMark } from "./pnl-replay.ts";
import styles from "./PnlReplayCard.module.css";

/** The card is drawn once at 360 × 456 and scales with its box, so the exported PNG is this same picture. */
export const REPLAY_W = 360;
export const REPLAY_H = 456;
const PLOT = { left: 18, right: 282, top: 122, bottom: 220 } as const;
const TAG_X = 290;
const PANEL = { x: 12, y: 262, w: 336, h: 132 } as const;
const FOOT = 410;
const SPARKS = [-150, -110, -70, -30, 10, 50, 140];
/** The skipped-coins line sits in the gap between the identity row and the top of the plot, clear of the head's tag. */
const NOTE_Y = 102;
/** One replay, start to end, at 1×. */
export const REPLAY_MS = 4200;

function tick(ms: number, intraday: boolean) {
  return intraday ? new Date(ms).toISOString().slice(11, 16)
    : new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function scale(replay: PnlReplay) {
  const values = replay.line.map(p => p.value);
  if (replay.kind === "portfolio") values.push(0);
  const high = Math.max(...values);
  const low = Math.min(...values);
  const pad = (high - low || Math.abs(high) || 1) * 0.12;
  const first = replay.line[0]!.at;
  const span = Math.max(1, replay.line.at(-1)!.at - first);
  return {
    x: (at: number) => PLOT.left + (PLOT.right - PLOT.left) * (at - first) / span,
    y: (value: number) => PLOT.bottom - (PLOT.bottom - PLOT.top) * (value - (low - pad)) / (high - low + 2 * pad),
  };
}

function toneColor(tone: ReplayFrame["tone"]) {
  return tone === "down" ? pnlPaint.loss : tone === "up" ? pnlPaint.gain : pnlPaint.ink;
}

function Avatar({ replay, clip }: Readonly<{ replay: PnlReplay; clip: string }>) {
  const remote = replay.avatar?.startsWith("https://");
  const { image, onFailed } = useAvatarImage(remote ? replay.avatar : null, cardAvatarSources);
  const photo = remote ? image : replay.avatar;
  return <>
    <circle cx="52" cy="48" r="36" fill={pnlPaint.tile} />
    {photo
      ? <image href={photo} onError={onFailed} x="16" y="12" width="72" height="72" preserveAspectRatio="xMidYMid slice" clipPath={`url(#${clip})`} />
      : <text x="52" y="59" fontSize="32" fontWeight="800" textAnchor="middle">{[...replay.callsign][0]?.toUpperCase()}</text>}
  </>;
}

function Identity({ replay, ids }: Readonly<{ replay: PnlReplay; ids: Ids }>) {
  const chip = 12 * 0.62 * replay.status.length + 18;
  const label = replay.coin ? "$" + replay.coin.symbol.replace(/^\$/, "") : "Portfolio";
  const name = replay.sale?.identity ?? "@" + replay.callsign;
  return <g>
    <Avatar replay={replay} clip={ids.avatar} />
    <text x="100" y="43" fontSize={fitText(name, replay.coin ? 128 : 148, 20)} fontWeight="800" letterSpacing="-.01em">{name}</text>
    <rect x="100" y="53" width={chip} height="20" rx="10" fill={pnlPaint.tile} />
    <text x={100 + chip / 2} y="67" fontSize="12" fontWeight="700" textAnchor="middle" fill={pnlPaint.label}>{replay.status}</text>
    {replay.coin ? <>
      <circle cx="326" cy="44" r="14" fill={pnlPaint.tile} />
      {replay.coin.icon
        ? <image href={replay.coin.icon} x="312" y="30" width="28" height="28" preserveAspectRatio="xMidYMid slice" clipPath={`url(#${ids.coin})`} />
        : <text x="326" y="49" fontSize="13" fontWeight="800" textAnchor="middle">{[...label.slice(1)][0]?.toUpperCase()}</text>}
      <text x="304" y="50" fontSize={fitText(label, 72, 17)} fontWeight="800" textAnchor="end" letterSpacing="-.01em">{label}</text>
    </> : <text x="340" y="50" fontSize="17" fontWeight="800" textAnchor="end" letterSpacing="-.01em">{label}</text>}
  </g>;
}

function Mark({ mark, x, y, kind }: Readonly<{ mark: ReplayMark; x: number; y: number; kind: PnlReplay["kind"]; }>) {
  const sell = mark.side === "sell";
  const fill = sell ? pnlPaint.loss : pnlPaint.gain;
  const clip = useId();
  return <g className={styles.mark}>
    <line x1={x} x2={x} y1={y + 11} y2={PLOT.bottom + 6} stroke={pnlPaint.ink} strokeOpacity=".22" strokeDasharray="2 4" />
    <circle cx={x} cy={y} r="11" fill={pnlPaint.canvas} />
    {kind === "portfolio" && mark.icon ? <>
      <clipPath id={clip}><circle cx={x} cy={y} r="9" /></clipPath>
      <image href={mark.icon} x={x - 9} y={y - 9} width="18" height="18" preserveAspectRatio="xMidYMid slice" clipPath={`url(#${clip})`} />
      <circle cx={x} cy={y} r="9.75" fill="none" stroke={fill} strokeWidth="1.5" />
    </> : <>
      <circle cx={x} cy={y} r="9" fill={fill} />
      <text x={x} y={y + 4.25} fontSize="12" fontWeight="900" textAnchor="middle" fill={pnlPaint.canvas}>{kind === "portfolio" && mark.symbol ? [...mark.symbol][0]!.toUpperCase() : sell ? "S" : "B"}</text>
    </>}
  </g>;
}

type Ids = { avatar: string; plot: string; area: string; coin: string };

function Chart({ replay, frame, ids, burst }: Readonly<{ replay: PnlReplay; frame: ReplayFrame; ids: Ids; burst?: number }>) {
  const s = scale(replay);
  const points = replay.line.map(p => [Math.round(s.x(p.at) * 100) / 100, Math.round(s.y(p.value) * 100) / 100] as const);
  const d = smooth(points.map(p => [p[0], p[1]]));
  const color = replay.sale ? pnlPaint.pink : toneColor(frame.tone);
  const headX = PLOT.left + (PLOT.right - PLOT.left) * frame.x;
  const headY = s.y(frame.value);
  const tagY = Math.min(PLOT.bottom - 6, Math.max(PLOT.top + 6, headY));
  const tagW = Math.min(66, Math.max(52, 12 * 0.6 * frame.tag.length + 16));
  const zero = replay.kind === "portfolio" ? s.y(0) : null;
  const first = replay.line[0]!.at;
  const last = replay.line.at(-1)!.at;
  const intraday = last - first < 86_400_000;
  return <g>
    <defs>
      <clipPath id={ids.plot}><rect x="0" y="0" width={headX + 0.5} height={REPLAY_H} /></clipPath>
      <linearGradient id={ids.area} x1="0" y1={PLOT.top} x2="0" y2={PLOT.bottom + 8} gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor={color} stopOpacity=".22" />
        <stop offset="1" stopColor={color} stopOpacity="0" />
      </linearGradient>
    </defs>
    {zero !== null ? <line x1={PLOT.left} x2={PLOT.right} y1={zero} y2={zero} stroke={pnlPaint.ink} strokeOpacity=".28" strokeDasharray="3 5" /> : null}
    <g clipPath={`url(#${ids.plot})`}>
      <path d={`${d}L${points.at(-1)![0]} ${PLOT.bottom + 8}L${points[0]![0]} ${PLOT.bottom + 8}Z`} fill={`url(#${ids.area})`} />
      <path className={styles.line} d={d} fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </g>
    {replay.marks.slice(0, frame.shown).map((mark, i) => <Mark key={mark.at + mark.side + i} kind={replay.kind} mark={mark} x={s.x(mark.at)} y={s.y(valueAt(replay.line, mark.at))} />)}
    <line x1={headX + 8} x2={TAG_X} y1={headY} y2={tagY} stroke={color} strokeOpacity=".55" strokeDasharray="3 4" />
    <circle className={styles.halo} cx={headX} cy={headY} r="10" fill={color} fillOpacity=".3" />
    <circle cx={headX} cy={headY} r="5" fill={color} stroke={pnlPaint.canvas} strokeWidth="2" />
    {/* A gain that lands throws a short spray of sparks off the head; never on a loss, never in the PNG. */}
    {burst && frame.tone === "up" ? <g key={burst} transform={`translate(${headX} ${headY})`} aria-hidden="true">
      {SPARKS.map((angle, i) => <g key={angle} transform={`rotate(${angle})`}>
        <path className={styles.spark} data-reach={i % 3} d="M0-7C1.2-1.2 1.2-1.2 7 0 1.2 1.2 1.2 1.2 0 7-1.2 1.2-1.2 1.2-7 0-1.2-1.2-1.2-1.2 0-7Z" fill={i % 2 ? pnlPaint.pink : pnlPaint.white} />
      </g>)}
    </g> : null}
    <rect x={TAG_X} y={tagY - 11} width={tagW} height="22" rx="6" fill={color} />
    <text x={TAG_X + tagW / 2} y={tagY + 4.5} fontSize={fitText(frame.tag, tagW - 8, 12)} fontWeight="800" textAnchor="middle" fill={pnlPaint.canvas}>{frame.tag}</text>
    <text x={PLOT.left} y="244" fontSize="12" fontWeight="700" fill={pnlPaint.subtle}>{tick(first, intraday)}</text>
    <text x={(PLOT.left + PLOT.right) / 2} y="244" fontSize="12" fontWeight="700" textAnchor="middle" fill={pnlPaint.subtle}>{intraday ? "UTC" : tick((first + last) / 2, false)}</text>
    <text x={PLOT.right} y="244" fontSize="12" fontWeight="700" textAnchor="end" fill={pnlPaint.subtle}>{tick(last, intraday)}</text>
  </g>;
}

/** Two receipt amounts on the same scale, when there is no price history to plot. */
function ReceiptBars({ replay, frame }: Readonly<{ replay: PnlReplay; frame: ReplayFrame }>) {
  if (!replay.sale) return null;
  const { cost, proceeds } = replay.sale;
  const largest = Math.max(cost, proceeds);
  const bars = [cost, proceeds];
  return <g>{bars.map((amount, index) => {
    const y = 131 + index * 64;
    const fill = index ? toneColor(frame.tone) : pnlPaint.label;
    const progress = Math.max(0, Math.min(1, frame.x * 2 - index));
    const [label, value] = replay.facts[index]!;
    return <g key={label}>
      <text x="20" y={y} fontSize="14" fontWeight="700" fill={pnlPaint.label}>{label}</text>
      <text x="340" y={y} fontSize={fitText(value, 224, 18)} textAnchor="end" fontWeight="800">{value}</text>
      <rect x="20" y={y + 10} width="320" height="14" rx="7" fill={pnlPaint.tile} />
      {largest > 0 && <rect x="20" y={y + 10} width={320 * (amount / largest) * progress} height="14" rx="7" fill={fill} />}
    </g>;
  })}</g>;
}

/** Inter 900 italic runs about a tenth wider than the share card's advance table at these sizes. */
const ITALIC = 1.1;
/** The advance table has no no-break space; it is narrower than the default it falls back to. */
const figureWidth = (text: string) => width(text) - 0.35 * (text.split("\u00a0").length - 1);

function Figures({ replay, frame, burst }: Readonly<{ replay: PnlReplay; frame: ReplayFrame; burst?: number }>) {
  const color = toneColor(frame.tone);
  const cx = REPLAY_W / 2;
  const pill = frame.pct ? Math.min(150, 13 * 0.72 * frame.pct.length + 20) : 0;
  const room = PANEL.w - 40 - (pill ? pill + 12 : 0);
  const size = Math.min(40, Math.floor(room / Math.max(1, figureWidth(frame.pnl) * ITALIC)));
  const number = figureWidth(frame.pnl) * ITALIC * size;
  const row = number + (pill ? pill + 12 : 0);
  const left = cx - row / 2;
  const columns = replay.facts.slice(0, 3);
  const col = PANEL.w / columns.length;
  const top = PANEL.y;
  return <g>
    <rect x={PANEL.x} y={top} width={PANEL.w} height={PANEL.h} rx="16" fill={pnlPaint.tile} />
    <text textLength={number} lengthAdjust="spacingAndGlyphs" key={burst} className={burst ? styles.landed : styles.figure} x={left} y={top + 50} fontSize={size} fontWeight="900" fontStyle="italic" letterSpacing="-.03em" fill={color}>{frame.pnl}</text>
    {frame.pct ? <>
      <rect x={left + number + 12} y={top + 50 - 21} width={pill} height="26" rx="13" fill={color} fillOpacity=".16" />
      <text x={left + number + 12 + pill / 2} y={top + 50 - 3} fontSize={fitText(frame.pct, pill - 12, 13)} fontWeight="800" textAnchor="middle" fill={color}>{frame.pct}</text>
    </> : null}
    <line x1={PANEL.x + 14} x2={PANEL.x + PANEL.w - 14} y1={top + 72} y2={top + 72} stroke={pnlPaint.ink} strokeOpacity=".08" />
    {columns.map(([name, value], i) => <g key={name}>
      {i ? <line x1={PANEL.x + col * i} x2={PANEL.x + col * i} y1={top + 84} y2={top + 118} stroke={pnlPaint.ink} strokeOpacity=".08" /> : null}
      <text x={PANEL.x + col * (i + .5)} y={top + 95} fontSize="12" fontWeight="700" textAnchor="middle" fill={pnlPaint.subtle}>{name}</text>
      <text x={PANEL.x + col * (i + .5)} y={top + 116} fontSize={fitText(i === columns.length - 1 && replay.kind === "trade" ? frame.tag : value, col - 8, 15)} fontWeight="800" textAnchor="middle">{i === columns.length - 1 && replay.kind === "trade" ? frame.tag : value}</text>
    </g>)}
  </g>;
}

function Footer({ replay }: Readonly<{ replay: PnlReplay }>) {
  return <g>
    <path d={`M0 ${FOOT}h${REPLAY_W}v${REPLAY_H - FOOT - 20}a20 20 0 0 1-20 20H20A20 20 0 0 1 0 ${REPLAY_H - 20}Z`} fill={pnlPaint.washEnd} />
    {/* The Blast lockup (pink helmet, white wordmark) from the share art, 21px tall. */}
    <g transform={`translate(20 ${FOOT + 12}) scale(.5) translate(-44 -44)`} dangerouslySetInnerHTML={{ __html: LOCKUP }} />
    <text x="340" y={FOOT + 20} fontSize={replay.sale ? 12 : fitText("Trade with @" + replay.callsign, 208, 12)} fontWeight="700" textAnchor="end" fill={pnlPaint.subtle}>{replay.sale ? new Date(replay.endMs).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "Trade with @" + replay.callsign}</text>
    <text x="340" y={FOOT + 36} fontSize="12" fontWeight="800" textAnchor="end" fill={pnlPaint.pink}>blast.fun</text>
  </g>;
}

/** The card itself at one moment: what the PNG shows at the end, and each frame of the replay. */
export function PnlReplayArt({ replay, progress, fontData, burst }: Readonly<{ replay: PnlReplay; progress: number; fontData?: readonly string[]; burst?: number }>) {
  const id = useId().replace(/:/g, "");
  const ids = { avatar: id + "a", plot: id + "p", area: id + "g", coin: id + "c" };
  const frame = replayFrame(replay, progress);
  return <svg xmlns="http://www.w3.org/2000/svg" className={styles.art} viewBox={`0 0 ${REPLAY_W} ${REPLAY_H}`} width={REPLAY_W} height={REPLAY_H}
    fontFamily="Inter, 'Helvetica Neue', Arial, sans-serif" fill={pnlPaint.ink} role="img"
    aria-label={replay.sale?.description ?? `@${replay.callsign} ${replay.coin ? "$" + replay.coin.symbol : "portfolio"} PnL ${frame.pnl}${frame.pct ? ", " + frame.pct : ""}${replay.note ? ". " + replay.note : ""}`}>
    <defs>
      {/* The PNG and video embed their fonts: an SVG drawn into a canvas loads nothing, and no page class reaches it. */}
      {fontData ? <style>{fontCss(fontData) + "text{font-variant-numeric:tabular-nums}"}</style> : null}
      <clipPath id={ids.avatar}><circle cx="52" cy="48" r="36" /></clipPath>
      <clipPath id={ids.coin}><circle cx="326" cy="44" r="14" /></clipPath>
      <pattern id={id + "d"} width="12" height="12" patternUnits="userSpaceOnUse"><circle cx="6" cy="6" r=".9" fill={pnlPaint.ink} fillOpacity=".07" /></pattern>
      <radialGradient id={id + "w"} cx="300" cy="120" r="320" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor={pnlPaint.pink} stopOpacity=".09" /><stop offset="1" stopColor={pnlPaint.pink} stopOpacity="0" /></radialGradient>
    </defs>
    <rect width={REPLAY_W} height={REPLAY_H} rx="20" fill={pnlPaint.canvas} />
    <rect width={REPLAY_W} height={REPLAY_H} rx="20" fill={`url(#${id}w)`} />
    {/* A quiet dot grid behind the line: depth without lines that compete with it. */}
    <rect x="0" y="108" width={REPLAY_W} height="144" fill={`url(#${id}d)`} />
    <Identity replay={replay} ids={ids} />
    {replay.note ? <text x={PLOT.left} y={NOTE_Y} fontSize={fitText(replay.note, 324, 12)} fontWeight="700" fill={pnlPaint.subtle}>{replay.note}</text> : null}
    {replay.line.length > 1 ? <Chart replay={replay} frame={frame} ids={ids} burst={burst} /> :
      <ReceiptBars replay={replay} frame={frame} />}
    <Figures replay={replay} frame={frame} burst={burst} />
    <Footer replay={replay} />
  </svg>;
}

/** The share card's own Inter cuts, so the screen and the PNG match. Added once through the font API. */
let replayFonts: Promise<unknown> | undefined;
function loadReplayFonts() {
  if (replayFonts || typeof FontFace === "undefined") return;
  replayFonts = Promise.all(([["700", "normal"], ["800", "normal"], ["900", "italic"]] as const).map(([weight, style]) => {
    const face = new FontFace("Inter", `url(/social/inter/${weight}.woff2) format("woff2")`, { weight, style, display: "swap" });
    document.fonts.add(face);
    return face.load();
  })).catch(() => { replayFonts = undefined; });
}

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof matchMedia === "undefined") return;
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reduced;
}

/**
 * The replay: the line draws from the first trade to now, each buy and sell lands as the head passes it, and the
 * PnL follows the line until it settles on the exact figure. Reduce Motion opens on the final frame.
 */
export function PnlReplayCard({ replay, autoPlay = true }: Readonly<{ replay: PnlReplay; autoPlay?: boolean }>) {
  useEffect(loadReplayFonts, []);
  const reduced = useReducedMotion();
  const [progress, setProgress] = useState(autoPlay ? 0 : 1);
  const [playing, setPlaying] = useState(autoPlay);
  const [speed, setSpeed] = useState<1 | 2>(1);
  const [burst, setBurst] = useState(0);
  const from = useRef<{ t: number; p: number } | null>(null);
  const scrubber = useId();

  // Reduce Motion shows the last frame and never plays on its own; the scrubber still works.
  const [touched, setTouched] = useState(false);
  const still = reduced && !touched;
  const shown = still ? 1 : progress;
  const running = playing && !still;

  useEffect(() => {
    if (!running) return;
    let raf = 0;
    const tick = (t: number) => {
      if (!from.current) from.current = { t, p: progress >= 1 ? 0 : progress };
      const next = Math.min(1, from.current.p + (t - from.current.t) * speed / REPLAY_MS);
      setProgress(next);
      if (next < 1) raf = requestAnimationFrame(tick);
      else { setPlaying(false); setBurst(b => b + 1); }
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); from.current = null; };
    // The loop restarts from the current progress whenever play or speed changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, speed]);

  const ended = shown >= 1;
  const toggle = () => {
    setTouched(true);
    if (ended) setProgress(0);
    setPlaying(!running || ended);
  };
  return <div className={styles.replay} data-playing={running || undefined}>
    <PnlReplayArt replay={replay} progress={shown} burst={ended && !reduced ? burst : 0} />
    <div className={styles.controls}>
      <IconButton hit aria-label={running ? "Pause replay" : ended ? "Replay from the start" : "Play replay"} onClick={toggle}>
        {running ? <PauseIcon /> : ended ? <ReplayIcon /> : <PlayIcon />}
      </IconButton>
      <label className="sr" htmlFor={scrubber}>Replay position</label>
      <RangeSlider id={scrubber} min={0} max={1000} step={1} value={Math.round(shown * 1000)}
        onChange={event => { setTouched(true); setPlaying(false); setProgress(Number(event.target.value) / 1000); }} />
      <IconButton hit size="lg" tone="muted" aria-label={`Replay speed ${speed}×, change speed`} onClick={() => setSpeed(speed === 1 ? 2 : 1)}>
        <span className={styles.speed}>{speed}×</span>
      </IconButton>
    </div>
  </div>;
}
