import type { DeltaDir } from "../../kit/Delta.tsx";

/**
 * How a move's direction is written, for every screen that shows one.
 *
 * The arrow and the sign are not decoration: they are the direction itself for anyone who cannot
 * separate the up and down colours, so a move is never red-or-green alone. The portfolio bar has
 * written them this way since Home V2; the profile's money pill reads from the same two tables so
 * one move cannot come to look like two different things on two screens.
 */
export const MOVE_SIGN: Readonly<Record<DeltaDir, string>> = { up: "+", down: "−", flat: "" };
export const MOVE_ARROW: Readonly<Record<DeltaDir, string>> = { up: "▲", down: "▼", flat: "" };
