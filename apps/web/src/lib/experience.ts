type Environment = Readonly<Record<string, string | undefined>>;

/** Legacy Mission Control API routes are enabled only when the server sets exactly "true". */
export function isBlastExperienceEnabled(environment: Environment = process.env): boolean {
  return environment.BLAST_EXPERIENCE_ENABLED === "true";
}

/**
 * The new app's screens and their reads (`/api/app/*`): on only where the
 * server sets exactly "true" (dev.blast.fun); off, `/api/app/*` answers 404.
 */
export function isBlastV2UiEnabled(environment: Environment = process.env): boolean {
  return environment.BLAST_V2_UI === "true";
}
