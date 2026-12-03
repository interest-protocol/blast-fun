"use client";

export type BridgePanelProps = {
  frame: "desktop" | "phone";
  onDone?: () => void;
};

// Placeholder while the real panel is built; keeps the import stable.
export function BridgePanel(_props: BridgePanelProps) {
  return <div data-bridge-panel="" />;
}
