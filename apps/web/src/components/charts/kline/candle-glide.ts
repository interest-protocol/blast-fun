import type { Bar } from "./kline-model.ts";
import { prefersReducedMotion } from "#web/components/ui-libraries/browser-prefs.ts";
import { T2 } from "#web/components/blast-ui/motion-tokens.ts";

/** Where the open candle stands `share` (0 to 1) of the way from `from` to `to`: only its close, high and low move. */
export function glidedBar(from: Bar, to: Bar, share: number): Bar {
  if (share >= 1) return to;
  const eased = 1 - (1 - share) ** 3;
  const between = (key: "close" | "high" | "low") => from[key] + (to[key] - from[key]) * eased;
  const close = between("close");
  return { ...to, close, high: Math.max(between("high"), to.open, close), low: Math.min(between("low"), to.open, close) };
}

export type CandleGlide = ReturnType<typeof candleGlide>;

/**
 * Moves the open candle to each trade's price instead of jumping there, so a trader sees which way it was pushed. The
 * price line, its tag and the header take the trade at once; only the candle's body and wicks travel. A trade that lands
 * midway sets off from where the candle is, counting the time since it was last drawn, so trades that land every frame never hold it still. A trade that opens a candle grows it from its open.
 * Behind a modal (`covered`) nobody sees it move, so it is drawn once. `settled` runs once it arrives: what is measured off the candle is read then.
 */
export function candleGlide(draw: (bar: Bar) => void, settled: () => void, covered: () => boolean = () => false) {
  let frame = 0;
  let shown: Bar | null = null;
  let target: Bar | null = null;
  let drawnAt = 0;
  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
  }
  function paint(bar: Bar) {
    shown = bar;
    draw(bar);
  }
  /** Ends a glide where its trade put the candle: call it before a newer bar is drawn. */
  function settle() {
    if (!frame) return;
    stop();
    if (target) paint(target);
  }
  return {
    settle,
    /** Where a candle on its way will stand; null when none is. The price range and the marks take it from the start. */
    arriving: () => frame ? target : null,
    /** Draws `bar`, the newest one, over the next frames. `before` is the newest bar the chart held until now. */
    to(bar: Bar, before: Bar | undefined) {
      const same = before?.timestamp === bar.timestamp;
      const gliding = same && frame !== 0;
      const from = !same ? { ...bar, close: bar.open, high: bar.open, low: bar.open } : gliding && shown ? shown : before;
      // The candle before it closed: leave it where it ended, not where it was on the way.
      if (same) stop();
      else settle();
      target = bar;
      // A correction or another rate is no trade: it is right at once.
      const traded = bar.volume > (same ? before.volume : 0);
      if (!traded || document.hidden || covered() || prefersReducedMotion()) return paint(bar);
      const started = gliding ? drawnAt : performance.now();
      const step = () => {
        drawnAt = performance.now();
        const share = Math.min(1, (drawnAt - started) / T2);
        frame = share < 1 ? requestAnimationFrame(step) : 0;
        paint(glidedBar(from, bar, share));
        if (share === 1) settled();
      };
      // The first frame already carries the new volume, and the bar itself when it is new.
      step();
    },
    stop,
  };
}
