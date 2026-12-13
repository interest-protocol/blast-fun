/** Action variants and placement slots from the shared global stylesheet. */
export const actionClasses = {
  ghost: "btn btn-ghost",
  ink: "btn btn-ink",
  largeOutline: "btn btn-line btn-lg",
  largePrimary: "btn btn-primary btn-lg",
  outline: "btn btn-line",
  primary: "btn btn-primary",
  quiet: "btn btn-quiet",
  smallGhost: "btn btn-ghost btn-sm",
  smallOutline: "btn btn-line btn-sm",
  smallPrimary: "btn btn-primary btn-sm",
  smallQuiet: "btn btn-quiet btn-sm",
  wideOutline: "btn btn-line btn-lg btn-block",
  widePrimary: "btn btn-primary btn-lg btn-block",
  wideQuiet: "btn btn-quiet btn-block",
} as const;

export const uiSlots = {
  card: "card",
  coinAction: "coinPrimaryAction",
  coinPostQuantumLink: "coinPostQuantumLink",
  iconButton: "icon-btn",
  list: "list",
  number: "num",
  tile: "tile",
  verified: "verified",
} as const;
