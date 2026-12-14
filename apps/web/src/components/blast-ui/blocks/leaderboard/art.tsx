import styles from "./Leaderboard.module.css";
import {
  artworkColors as c,
  brandPaint,
  podiumPaint,
} from "#web/components/blast-ui/artwork-colors";
import { useId } from "react";
import brand from "@blast/core/modules/mission-control/card-renderer/brand-paths.json" with { type: "json" };

// Three enamel helmet editions. The cutout bolt is the real Blast silhouette.
const paints = [
  c.blastPink,
  brandPaint.phantom,
  c.flame,
  c.gain,
  c.suiBlue,
  c.goldEnd,
];
const medals = [c.goldEnd, podiumPaint.silver, podiumPaint.bronze];
const night = podiumPaint.midnight;
export function Helmet({ rank }: { rank: number }) {
  const id = useId(),
    paint = medals[rank - 1] ?? paints[(rank - 1) % paints.length];
  return (
    <svg viewBox="0 0 160 134" aria-hidden="true">
      <defs>
        <linearGradient id={id} x2=".28" y2="1">
          <stop stopColor={c.white} />
          <stop offset=".22" stopColor={paint} />
          <stop offset=".68" stopColor={paint} />
          <stop offset="1" stopColor={night} />
        </linearGradient>
      </defs>
      <g transform="translate(8 32) scale(.33) translate(-408.5 -396.5)">
        <path
          d={brand.helmet}
          fill={night}
          stroke={night}
          strokeWidth="26"
          strokeLinejoin="round"
        />
        <path
          d={brand.helmet}
          fill={night}
          stroke={paint}
          strokeWidth="8"
          fillRule="evenodd"
        />
        <path d={brand.helmet} fill={"url(#" + id + ")"} fillRule="evenodd" />
      </g>
      <path fill={c.white} opacity=".82" d="M43 69q4-20 27-29-18 12-20 26Z" />
      {rank === 1 && (
        <g
          transform="translate(94 42) rotate(15)"
          stroke={night}
          strokeWidth="3"
          strokeLinejoin="round"
        >
          <defs>
            <linearGradient id={id + "crown"} x1="0" x2="1" y2=".25">
              <stop stopColor={c.blastPink} />
              <stop offset=".35" stopColor={podiumPaint.crownShine} />
              <stop offset=".64" stopColor={c.blastPink} />
              <stop offset="1" stopColor={podiumPaint.crownEdge} />
            </linearGradient>
          </defs>
          <path
            fill={night}
            opacity=".35"
            stroke="none"
            d="M-25 -5Q0 0 25 -5L24 4Q0 13 -25 4Z"
          />
          <path
            fill={"url(#" + id + "crown)"}
            d="M-24 -6L-31 -31L-12 -20L0 -38L12 -20L31 -31L24 -6Q0 1 -24 -6Z"
          />
          <path
            fill={podiumPaint.crown}
            stroke="none"
            d="M-27 -26L-21 -10L-15 -13ZM25 -25L15 -13L21 -10Z"
          />
          <path
            fill={"url(#" + id + "crown)"}
            d="M-25 -10Q0 -5 25 -10L25 0Q0 8 -25 0Z"
          />
          <path
            fill={c.goldLight}
            strokeWidth="2"
            d="M0 -26L5 -19L0 -12L-5 -19Z"
          />
          <path
            stroke={c.white}
            strokeWidth="2"
            strokeLinecap="round"
            d="M-19 -5L-13 -4"
          />
        </g>
      )}
      <g transform={rank === 1 ? "translate(12 17)" : undefined}>
        <path
          className={styles.sparkle}
          fill={c.white}
          d="M117 36l3 10 10 3-10 3-3 10-3-10-10-3 10-3Z"
        />
      </g>
    </svg>
  );
}

function Firework({ x, y, hue }: { x: number; y: number; hue: string }) {
  return (
    <g
      className={styles.stillBurst}
      transform={"translate(" + x + " " + y + ")"}
      fill={hue}
    >
      {Array.from({ length: 16 }, (_, i) => (
        <g key={i} transform={"rotate(" + i * 22.5 + ")"}>
          <path
            d={
              i % 2
                ? "M-1 16h2v13h-2Z M-1 35h2v3h-2Z"
                : "M-1 26h2v12h-2Z M-2 42h4v4h-4Z"
            }
          />
        </g>
      ))}
    </g>
  );
}
export function StageLights() {
  const id = useId();
  return (
    <svg
      viewBox="0 0 1060 310"
      preserveAspectRatio="xMidYMax slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id} x2="0" y2="1">
          <stop stopColor={podiumPaint.sky} />
          <stop offset=".56" stopColor={podiumPaint.glow} />
          <stop offset="1" stopColor={c.blastPink} />
        </linearGradient>
      </defs>
      <path fill={"url(#" + id + ")"} d="M0 0h1060v310H0Z" />
      <g opacity=".6">
        {Array.from({ length: 29 }, (_, i) => (
          <path
            key={i}
            fill={c.blastPink}
            opacity=".18"
            d={"M530 270L" + (i * 87 - 700) + " -40h39Z"}
          />
        ))}
      </g>
      {Array.from({ length: 110 }, (_, i) => (
        <path
          key={i}
          fill={[c.white, c.blastPink, c.goldEnd, brandPaint.phantom][i % 4]}
          d={i % 7 === 0 ? "M-1-6h2v5h5v2H1v5h-2V1h-5v-2h5Z" : "M0 0h2v4H0Z"}
          transform={
            "translate(" +
            ((i * 149) % 1060) +
            " " +
            ((i * 131) % 218) +
            ") rotate(" +
            (i % 7 ? i * 31 : 0) +
            ")"
          }
        />
      ))}
      <Firework x={143} y={90} hue={c.blastPink} />
      <Firework x={900} y={115} hue={c.goldEnd} />
      <Firework x={415} y={79} hue={brandPaint.phantom} />
      <Firework x={624} y={66} hue={c.blastPink} />
    </svg>
  );
}
