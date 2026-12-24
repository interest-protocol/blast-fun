import { z } from "zod";
import { socialNotificationSchema } from "./notifications.ts";
import { socialSignalsSchema } from "./signals.ts";

/** Rows as a browser should read them: one it cannot parse is left out, and the page keeps the rest. */
function rows<Schema extends z.ZodType>(row: Schema) {
  return z.array(z.unknown()).transform(items => items.flatMap(item => {
    const parsed = row.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  }));
}

const { trades, bonding, presales } = socialSignalsSchema.shape;
const person = trades.element.shape.people.element.strip();
const people = z.array(person.extend({ account: z.xor([z.null(), person.shape.account.options[1].strip()]) }));
const note = socialNotificationSchema.strip();

/**
 * The signals page a browser reads: a field the server adds is ignored at every depth, and a row this tab has no
 * words for is dropped, because a response schema rejects only wrong fields (Jose, 2026-12-04). The strict
 * `socialSignalsSchema` is what the published JSON schema and the route tests hold the server to.
 */
export const socialSignalsWireSchema = socialSignalsSchema.strip().extend({
  trades: rows(trades.element.strip().extend({ coin: trades.element.shape.coin.strip(), people })),
  bonding: rows(bonding.element.strip().extend({ note, curve: z.xor([z.null(), bonding.element.shape.curve.options[1].strip()]) })),
  presales: rows(presales.element.strip().extend({ note, people })),
  payouts: rows(note),
  moves: rows(note),
});
