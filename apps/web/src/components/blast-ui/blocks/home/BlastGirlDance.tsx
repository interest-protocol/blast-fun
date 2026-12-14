"use client";

import { useEffect, useState, type ReactNode } from "react";

import { HelmetMark } from "../../Icons.tsx";
import { EmptyState } from "../../EmptyState.tsx";
import { useReducedMotion } from "../../use-shell-prefs.ts";
import styles from "./BlastGirlDance.module.css";

const COMMON_DANCES = ["gangnam", "macarena", "bhangra", "breaking"] as const;
type Dance = (typeof COMMON_DANCES)[number] | "moonwalk";

const NEXT_COMMON_DANCES = {
  gangnam: ["macarena", "bhangra", "breaking"],
  macarena: ["gangnam", "bhangra", "breaking"],
  bhangra: ["gangnam", "macarena", "breaking"],
  breaking: ["gangnam", "macarena", "bhangra"],
  moonwalk: COMMON_DANCES,
} as const;

const DANCE_DURATION_MS = 6_000;
const MOONWALK_CHANCE = 1 / 1_000;
const ART = "/blast-ui/launches";

function pickNextDance(current: Dance | null, roll: number): Dance {
  if (current !== "moonwalk" && roll < MOONWALK_CHANCE) return "moonwalk";

  const choices = current ? NEXT_COMMON_DANCES[current] : COMMON_DANCES;
  const commonRoll = current === "moonwalk" ? roll : (roll - MOONWALK_CHANCE) / (1 - MOONWALK_CHANCE);
  return choices[Math.floor(commonRoll * choices.length)] ?? choices[0];
}

export function BlastGirlDance({ animate = true }: Readonly<{ animate?: boolean }>) {
  const [dance, setDance] = useState<Dance | null>(null);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (!animate || reducedMotion) return;

    const timer = window.setTimeout(
      () => setDance(pickNextDance(dance, Math.random())),
      dance ? DANCE_DURATION_MS : 0,
    );
    return () => window.clearTimeout(timer);
  }, [animate, dance, reducedMotion]);

  return (
    <picture className={styles.art}>
      {animate && !reducedMotion && dance ? (
        <source media="(prefers-reduced-motion: no-preference)" srcSet={`${ART}/blast-girl-${dance}.gif`} />
      ) : null}
      <img alt="" height={112} src={`${ART}/blast-girl-dance.png`} width={112} />
    </picture>
  );
}

/** One hero per feed. Adjacent desktop lanes use a small, still mark. */
export function HomeEmpty({ title, children, action, lane = false }: Readonly<{
  title: string; children?: ReactNode; action?: ReactNode; lane?: boolean;
}>) {
  return <EmptyState action={action} className={styles.home}
    illustration={lane ? undefined : <BlastGirlDance />} icon={lane ? <HelmetMark /> : undefined}
    role="status" title={title}>{children}</EmptyState>;
}
