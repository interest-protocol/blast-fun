import { z } from "zod";

export const id = z.int().positive();
const human = z.object({ id, is_bot: z.literal(false) });
const privateMessage = z.object({
  chat: z.object({ id, type: z.literal("private") }),
  date: id,
  forward_origin: z.never().optional(),
  forward_date: z.never().optional(),
  forward_from: z.never().optional(),
  forward_from_chat: z.never().optional(),
  forward_sender_name: z.never().optional(),
  sender_chat: z.never().optional(),
  via_bot: z.never().optional(),
  guest_bot_caller_user: z.never().optional(),
  guest_bot_caller_chat: z.never().optional(),
  is_automatic_forward: z.never().optional(),
  is_from_offline: z.never().optional(),
  business_connection_id: z.never().optional(),
  sender_business_bot: z.never().optional(),
});

const data = z
  .string()
  .min(1)
  .max(64)
  .refine((value) => Buffer.byteLength(value) <= 64);
export const buttons = z
  .array(
    z
      .array(z.object({ text: z.string().min(1).max(64), data }))
      .min(1)
      .max(8),
  )
  .min(1)
  .max(12);
export const queryId = z.string().min(1).max(128);
const callback = z.object({
  id: queryId,
  from: human,
  data,
  inline_message_id: z.never().optional(),
  game_short_name: z.never().optional(),
  message: privateMessage.extend({
    message_id: id,
    // Set when the bot last edited the message, which also redraws its buttons.
    edit_date: id.optional(),
    from: z.object({ id, is_bot: z.literal(true) }),
    reply_markup: z.object({
      inline_keyboard: z
        .array(
          z
            .array(z.object({ callback_data: data }))
            .min(1)
            .max(8),
        )
        .min(1)
        .max(12),
    }),
  }),
});

const updateId = z.int().nonnegative();
export const incoming = z.union([
  z.strictObject({
    update_id: updateId,
    message: privateMessage.extend({
      from: human,
      message_id: id.optional(),
      text: z.string().min(1).max(4096),
    }),
  }),
  z.strictObject({ update_id: updateId, callback_query: callback }),
]);
