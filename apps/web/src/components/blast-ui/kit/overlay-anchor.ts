import styles from "./overlay-anchor.module.css";

/**
 * Base UI Positioner props that lay the positioner over its trigger's box:
 * bottom-start, pulled back up by the trigger's height, never flipped or
 * shifted. The board positions its popups with CSS relative to a host the
 * size of the trigger; this recreates that host, so kit.css does the rest.
 */
export const overlayAnchor = {
  side: "bottom",
  align: "start",
  sideOffset: ({ anchor }: { anchor: { height: number } }) => -anchor.height,
  collisionAvoidance: { side: "none", align: "none", fallbackAxisSide: "none" },
  className: styles.anchor,
} as const;
