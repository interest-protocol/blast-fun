export const sections = ["positions", "trades", "theses", "launches", "calls"] as const;
/** Orders are yours alone. */
export const ownerSections = [...sections, "orders"] as const;
/** A wallet alone writes nothing and calls nothing. */
export const walletSections = ["positions", "trades", "launches"] as const;
export type Section = (typeof ownerSections)[number];
/** What anyone may read from an account that keeps its money to itself. */
export const publicSections: readonly Section[] = ["theses", "calls"];
