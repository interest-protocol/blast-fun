import { z } from "zod";

/**
 * Deleting the account in the app (docs/social/iphone-app-server.md, "Deleting the account"). The account is hidden at
 * once and erased seven days later. The sign-in and its wallet stay, so nobody loses what the wallet still holds.
 */
export const ACCOUNT_DELETION_PATH = "/api/social/me/deletion";

export const accountDeletionRequestSchema = z.strictObject({ confirm: z.literal(true) });

export const accountDeletionSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("none") }),
  /** Starts by itself when these orders of the app end. `DELETE` stops it. */
  z.object({ status: z.literal("waiting"), order_ids: z.array(z.string()) }),
  /** Hidden now. `DELETE` stops it until `erase_at_ms`. */
  z.object({ status: z.literal("scheduled"), erase_at_ms: z.number().int().positive() }),
  /** Erased. Making an account again starts a blank one with the same wallet. */
  z.object({ status: z.literal("erased") }),
]);
export type AccountDeletion = Readonly<z.infer<typeof accountDeletionSchema>>;
