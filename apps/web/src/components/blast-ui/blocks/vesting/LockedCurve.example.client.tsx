"use client";

import { LockedCurve } from "./LockedCurve.tsx";
import { now, rows } from "./example-data.ts";

const say = (coins: number) => coins + " NOVA";
const share = () => null;

export const LockedCurveExample = () => <LockedCurve rows={rows} nowMs={Number(now)} ticks={3} say={say} share={share} />;
