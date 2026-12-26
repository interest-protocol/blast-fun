export type CoinFields = Readonly<{ name: string; description: string; iconUrl: string }>;

/** The largest file the logo box takes; a big photo is made small before it is sent. */
export const LOGO_PICK_MAX_MB = 10;

/** The logo box: the picked file while it is sent and after, and why the last one was refused. */
export type LogoPick = Readonly<{ preview: string | null; uploading: boolean; error: string; onPick: (file: File) => void }>;

/** A field that cannot be saved: the words the button says, and what more there is to know. */
export type CoinFieldProblem = Readonly<{ field: keyof CoinFields; action: string; detail?: string }>;
