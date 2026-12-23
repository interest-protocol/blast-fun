/** Where the menu opens against its trigger (base-ui's positioner, set to the gate's `openMenu`). */
export type BlastMenuPlacement = Readonly<{
  side: "top" | "bottom" | "right";
  align: "start" | "center" | "end";
  /** The gap to the trigger, by the side it ends up on (a flipped menu can take another). */
  sideOffset: number | ((side: "top" | "bottom" | "right" | "left") => number);
  alignOffset?: number;
  /** `flip`: to the other side when it does not fit; `shift`: slide inside the viewport. */
  avoid: "flip" | "shift";
  /** Where along its top or bottom edge it grows from (the gate's `--ox`). */
  originX: string;
}>;
