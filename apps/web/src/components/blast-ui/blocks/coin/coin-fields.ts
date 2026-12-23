export type CoinFields = Readonly<{ name: string; description: string; iconUrl: string }>;

/** A field that cannot be saved: the words the button says, and what more there is to know. */
export type CoinFieldProblem = Readonly<{ field: keyof CoinFields; action: string; detail?: string }>;
