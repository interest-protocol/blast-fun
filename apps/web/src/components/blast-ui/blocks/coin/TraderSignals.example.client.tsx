"use client";

import type { ComponentProps } from "react";
import { TraderSignals } from "./TraderSignals.tsx";

/** The chart passes its own badge; this plain one stands in its place. */
const Count: ComponentProps<typeof TraderSignals>["Count"] = ({ trades, className }) =>
  trades > 1 && <b className={className} aria-hidden="true">{trades}</b>;

export function TraderSignalsExample({ marks }: Pick<ComponentProps<typeof TraderSignals>, "marks">) {
  return <TraderSignals marks={marks} Count={Count} />;
}
