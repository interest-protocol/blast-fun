import { MAX_DRAWINGS, type ChartDrawing } from "#web/components/blast-ui/blocks/coin/chart-drawings.ts";

/** What one change did to the drawings it touched: `before` is null for a new one, `after` for one taken away. */
export type DrawingStep = readonly Readonly<{ id: string; before: ChartDrawing | null; after: ChartDrawing | null }>[];
/** The viewer's own changes on this page, oldest first, and the ones taken back. */
export type DrawingHistory = Readonly<{ coin: string | null; past: readonly DrawingStep[]; future: readonly DrawingStep[] }>;

export const NO_HISTORY: DrawingHistory = { coin: null, past: [], future: [] };
const MOST_STEPS = 50;

export function stepBetween(before: readonly ChartDrawing[], after: readonly ChartDrawing[]): DrawingStep {
  const old = new Map(before.map(drawing => [drawing.id, drawing]));
  const now = new Map(after.map(drawing => [drawing.id, drawing]));
  return [...new Set([...old.keys(), ...now.keys()])].flatMap(id => {
    const was = old.get(id) ?? null, is = now.get(id) ?? null;
    return was === is ? [] : [{ id, before: was, after: is }];
  });
}

export const withStep = ({ past }: DrawingHistory, coin: string | null, step: DrawingStep): DrawingHistory => ({ coin, past: [...past, step].slice(-MOST_STEPS), future: [] });

const same = (a: ChartDrawing | null, b: ChartDrawing | null) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** What of a change can still be made again, or taken `back`: a drawing another tab has moved or removed since stays as it is there. */
const stillOurs = (drawings: readonly ChartDrawing[], step: DrawingStep, back: boolean): DrawingStep =>
  step.filter(({ id, before, after }) => same(drawings.find(drawing => drawing.id === id) ?? null, back ? after : before));

/** The drawings with one change made again, or taken `back`. Only the ones it touched: another tab can have drawn since. */
function applyStep(drawings: readonly ChartDrawing[], step: DrawingStep, back: boolean): readonly ChartDrawing[] {
  const to = new Map(step.map(({ id, before, after }) => [id, back ? before : after]));
  const kept = drawings.flatMap(drawing => {
    if (!to.has(drawing.id)) return [drawing];
    const next = to.get(drawing.id) ?? null;
    to.delete(drawing.id);
    return next ? [next] : [];
  });
  return [...kept, ...[...to.values()].filter(drawing => drawing !== null)];
}

/** A change made again, or taken `back`, on what is drawn now, and the part of it that was. Null while there is no room for what it brings. */
export function retakeStep(drawings: readonly ChartDrawing[], step: DrawingStep, back: boolean): Readonly<{ drawings: readonly ChartDrawing[]; step: DrawingStep }> | null {
  const ours = stillOurs(drawings, step, back);
  const next = ours.length ? applyStep(drawings, ours, back) : drawings;
  return next.length > Math.max(MAX_DRAWINGS, drawings.length) ? null : { drawings: next, step: ours };
}
