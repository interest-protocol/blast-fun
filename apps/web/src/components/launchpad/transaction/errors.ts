import { publicErrorMessage } from "#web/lib/errors.ts";

/** External exception text is never public diagnostic copy. */
export function describeError(error: unknown): string {
  return publicErrorMessage(error, "Something went wrong on our side. Try again.", "service_unavailable");
}
