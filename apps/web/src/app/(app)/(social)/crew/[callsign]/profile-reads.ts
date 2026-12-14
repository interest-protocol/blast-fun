import "server-only";

import { cache } from "react";

import { readProfileFromBackend } from "#web/lib/backend-api/social-reads.ts";

/**
 * The profile page's server reads, once per request: the page and its metadata
 * share each answer. The profile has no right column of its own (the
 * 2026-12-11 "Profile is the only place" board), and reads no presale calls.
 */
export const profileOf = cache(readProfileFromBackend);

/** The request's clock: every relative time on the page counts from the same instant. */
export const requestNow = cache((): number => Date.now());
