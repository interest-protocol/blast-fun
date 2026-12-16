import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { useReducedMotion } from "#web/components/blast-ui/use-shell-prefs";
import styles from "./Leaderboard.module.css";
import { party } from "./party";
import {
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
  createContext,
  useContext,
} from "react";
import {
  artworkColors as c,
  brandPaint,
} from "#web/components/blast-ui/artwork-colors";
import { IconButton } from "#web/components/blast-ui/kit/IconButton";
import { SoundIcon } from "#web/components/blast-ui/kit/icons";
import { SoundOffIcon } from "#web/components/blast-ui/blocks/home/desktop/desktop-icons";

const StageSettings = createContext<{
  pause: boolean;
  audio: ReturnType<typeof party> | null;
}>({ pause: false, audio: null });

export function Effects({ children }: { children: React.ReactNode }) {
  const hydrated = useHydrated();
  const reduced = useReducedMotion();
  const [override, setPause] = useState<boolean>();
  const pause = !hydrated || reduced || override === true;
  const [audio, setAudio] = useState<ReturnType<typeof party> | null>(null);
  useLayoutEffect(
    () => () => {
      audio?.close();
    },
    [audio],
  );
  return (
    <StageSettings.Provider value={{ pause, audio }}>
      <div className={styles.stageWrap} data-paused={pause}>
        {children}
        {!reduced && (
          <div className={styles.effectTools}>
            <IconButton
              size="lg"
              tone="overlay"
              aria-label={
                pause ? "Play podium animation" : "Pause podium animation"
              }
              onClick={() => setPause(!pause)}
            >
              <svg
                width="18"
                height="18"
                aria-hidden="true"
                fill="currentColor"
                viewBox="0 0 20 20"
              >
                <path
                  d={pause ? "M5 2L18 10 5 18Z" : "M4 3h4v14H4ZM12 3h4v14h-4Z"}
                />
              </svg>
            </IconButton>
            {hydrated && typeof AudioContext !== "undefined" && (
              <IconButton
                size="lg"
                tone="overlay"
                aria-label={
                  audio
                    ? "Mute music and fireworks"
                    : "Play music and fireworks"
                }
                title={
                  audio
                    ? "Mute music and fireworks"
                    : "Play music and fireworks"
                }
                aria-pressed={!!audio}
                onClick={() => {
                  if (audio) {
                    setAudio(null);
                    return;
                  }
                  const a = new AudioContext({
                    latencyHint: "interactive",
                    sampleRate: 48000,
                  });
                  setAudio(party(a));
                }}
              >
                {audio ? <SoundIcon /> : <SoundOffIcon />}
              </IconButton>
            )}
          </div>
        )}
      </div>
    </StageSettings.Provider>
  );
}

const colors = [c.blastPink, c.goldEnd, brandPaint.phantom, c.gain, c.suiBlue];
export function Fireworks({ celebrate }: { celebrate?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { pause, audio } = useContext(StageSettings);
  const settings = useRef({ pause, audio });
  const update = useRef<(() => void) | null>(null);
  const burst = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    settings.current = { pause, audio };
    update.current?.();
  }, [pause, audio]);
  useEffect(() => {
    burst.current = settings.current.pause ? undefined : celebrate;
  }, [celebrate]);
  useLayoutEffect(() => {
    const canvas = ref.current!,
      ctx = canvas.getContext("2d")!;
    if (!ctx) return;
    const stage = canvas.closest("." + styles.stageWrap);
    let frame = 0,
      previous = 0,
      time = 0,
      next = 0,
      index = 0,
      visible = false;
    let w = 0,
      h = 0;
    let needsSize = true;
    const resize = new ResizeObserver(() => {
      needsSize = true;
    });
    function measure() {
      const dpr = Math.min(devicePixelRatio, 1.5);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      needsSize = false;
    }
    resize.observe(canvas);
    // Fixed ring of four bursts. Draw each path from elapsed time, no per-frame particles or React updates.
    const sparks = Array.from({ length: 4 }, () => ({
      start: -5,
      x: 0,
      y: 0,
      r: 0,
      hue: "",
      sound: false,
    }));
    function launch(x: number, y: number, r: number, instant = false) {
      const b = sparks[index % 4]!;
      b.start = time - (instant ? 0.42 : 0);
      b.x = x;
      b.y = y;
      b.r = r;
      b.hue = colors[index % colors.length]!;
      b.sound = true;
      if (!instant && [0, 3, 5].includes(index % 8))
        settings.current.audio?.rise(x);
      index += 1;
    }
    function draw(now: number) {
      frame = requestAnimationFrame(draw);
      if (now - previous < 32) return;
      time += Math.min(0.06, (now - previous) / 1000);
      previous = now;
      if (needsSize) measure();
      ctx.clearRect(0, 0, w, h);
      const radius = Math.min(w * 0.135, 78);
      if (!index) {
        launch(0.25, 0.26, radius, true);
        launch(0.73, 0.18, radius * 0.7, true);
      }
      if (burst.current) {
        const focus =
          burst.current === 1 ? 0.5 : burst.current === 2 ? 0.18 : 0.82;
        launch(focus - 0.115, 0.2, radius * 1.12, true);
        launch(focus + 0.115, 0.21, radius, true);

        burst.current = undefined;
      }
      if (time >= next) {
        launch(
          [0.09, 0.86, 0.32, 0.7, 0.18, 0.94, 0.37, 0.77][index % 8]!,
          0.14 + (index % 4) * 0.048,
          radius * (0.66 + 0.16 * (index % 4)),
        );
        next = time + [1.04, 1.56, 0.78, 1.3, 1.04, 0.78, 1.56, 1.3][index % 8];
      }
      for (const b of sparks) drawSpark(b, radius);
      ctx.globalAlpha = 1;
    }
    function drawSpark(b: (typeof sparks)[number], radius: number) {
      const age = time - b.start;
      if (age > 1.7) return;
      const x = b.x * w,
        y = b.y * h;
      if (age < 0.36) {
        const py = y + h * 0.6 * (1 - age / 0.36) ** 2;
        ctx.fillStyle = b.hue;
        for (let j = 0; j < 9; j++) {
          ctx.globalAlpha = (9 - j) / 10;
          ctx.fillRect(x - 1.5, py + j * 4, 3, 3);
        }
        return;
      }
      if (b.sound) {
        if (radius > 0) settings.current.audio?.burst(b.x, b.r / radius);
        b.sound = false;
      }
      drawBloom(b, x, y, (age - 0.36) / 1.34);
    }
    function drawBloom(
      b: (typeof sparks)[number],
      x: number,
      y: number,
      t: number,
    ) {
      const remaining = 1 - t;
      const drag = remaining ** 3;
      const reach = 1 - drag;
      const fall = 32 * t * t;
      const brightness = Math.max(0, 1 - t * t);
      ctx.fillStyle = b.hue;
      ctx.globalAlpha = 0.16 * drag * remaining;
      ctx.beginPath();
      ctx.arc(x, y, b.r * reach, 0, Math.PI * 2);
      ctx.fill();
      for (let i = 0; i < 36; i++) {
        const a = (i * Math.PI) / 18 + 0.22,
          rad = reach * b.r * (i % 2 ? 0.61 : 1);
        const dx = Math.cos(a) * rad,
          dy = Math.sin(a) * rad;
        ctx.globalAlpha = brightness * (i % 3 === 0 ? 0.85 : 1);
        ctx.fillStyle = i % 4 ? b.hue : c.white;
        ctx.fillRect(x + dx, y + dy + fall, 2.7, 2.7);
        if (i % 6 === 0 && t < 0.67) {
          const glint = 3 * Math.sin(t * 12 + i) + 3;
          ctx.fillRect(x + dx + 1, y + dy + fall + 1 - glint, 1, 2 * glint);
          ctx.fillRect(x + dx + 1 - glint, y + dy + fall + 1, 2 * glint, 1);
        }
        ctx.globalAlpha *= 0.9 * remaining;
        ctx.beginPath();
        ctx.moveTo(x + dx, y + dy + fall);
        ctx.lineTo(x + dx * 0.74, y + dy * 0.74 + fall * 0.75);
        ctx.strokeStyle = b.hue;
        ctx.lineWidth = 1.65;
        ctx.stroke();
      }
    }

    // Keep visual time, the painted frame and the sound graph together.
    // Suspending freezes an in-flight tail. Playing continues that same burst.
    let revision = 0;
    function sync() {
      revision += 1;
      const current = revision;
      cancelAnimationFrame(frame);
      const { pause, audio } = settings.current;
      if (
        pause ||
        !visible ||
        document.hidden ||
        document.querySelector("." + styles.sharePopup)
      ) {
        stage?.setAttribute("data-sleep", "");
        burst.current = undefined;
        if (audio) void audio.context.suspend().catch(() => {});
        return;
      }
      function play() {
        if (current !== revision) return;
        stage?.setAttribute("data-started", "");
        stage?.removeAttribute("data-sleep");
        previous = performance.now();
        frame = requestAnimationFrame(draw);
      }
      if (audio) void audio.context.resume().then(play, play);
      else play();
    }
    update.current = sync;
    const obs = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting;
      sync();
    });
    obs.observe(canvas);
    // Stop painting behind the glass dialog, including on mobile sheets.
    const dialogs = new MutationObserver(sync);
    const root = canvas.closest("[data-blast-ui]");
    if (root) dialogs.observe(root, { childList: true });
    document.addEventListener("visibilitychange", sync);
    return () => {
      revision += 1;
      update.current = null;
      cancelAnimationFrame(frame);
      dialogs.disconnect();
      obs.disconnect();
      resize.disconnect();
      document.removeEventListener("visibilitychange", sync);
      ctx.clearRect(0, 0, w, h);
    };
  }, []);
  return <canvas aria-hidden="true" ref={ref} className={styles.fireworks} />;
}
