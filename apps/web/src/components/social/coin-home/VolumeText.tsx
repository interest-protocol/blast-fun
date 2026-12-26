import type { MarketVolume } from "./home-model.ts";

/**
 * A volume figure as text. A priced subtotal keeps its clean figure and says what it leaves out on hover and to a
 * screen reader (design system, "Missing optional metrics"); a complete one is the figure alone.
 */
export function VolumeText({ volume }: Readonly<{ volume: Pick<MarketVolume, "text" | "label" | "partial"> }>) {
  if (!volume.partial) return volume.text;
  return <span title={volume.label}><span aria-hidden="true">{volume.text}</span><span className="sr-only">{volume.label}</span></span>;
}
