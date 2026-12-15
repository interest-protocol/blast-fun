import type { message } from "./message.ts";

export type Destination = { token: string; chat: string; thread?: number };
export type Result =
  | { status: "sent"; id: number }
  | { status: "preview" | "uncertain" | "rejected" | "paused" }
  | { status: "retry"; wait: number };

type Message = ReturnType<typeof message>;

type Media = Buffer | { animation: Buffer } | { video: string };

function upload(destination: Destination, post: Message, media: Media) {
  const form = new FormData();
  form.set("chat_id", destination.chat);
  if (destination.thread) form.set("message_thread_id", String(destination.thread));
  form.set("caption", post.text);
  form.set("parse_mode", post.parse_mode);
  form.set("disable_notification", String(post.disable_notification));
  form.set("reply_markup", JSON.stringify(post.reply_markup));
  if (Buffer.isBuffer(media)) {
    form.set("photo", new Blob([new Uint8Array(media)], { type: "image/png" }), "blast.png");
  } else if ("video" in media) {
    form.set("video", media.video);
  } else {
    form.set("animation", new Blob([new Uint8Array(media.animation)], { type: "video/mp4" }), "blast.mp4");
  }
  return form;
}

function telegramMethod(media?: Media) {
  if (!media) return "sendMessage";
  if (Buffer.isBuffer(media)) return "sendPhoto";
  return "video" in media ? "sendVideo" : "sendAnimation";
}

function refusedMedia(media: Media, code: number, description: unknown) {
  if ("video" in media && code === 400 &&
      /wrong file identifier|file_id_invalid|file reference expired/i.test(String(description))) return true;
  return (code === 400 || code === 403) && typeof description === "string" && /photo|media|image|animation|video|gif/i.test(description);
}

function retryDelay(seconds: unknown): number {
  return typeof seconds === "number" && Number.isSafeInteger(seconds) && seconds > 0 ? seconds * 1000 : 60_000;
}

export async function send(destination: Destination, post: Message, request = fetch, media?: Media): Promise<Result> {
  try {
    const method = telegramMethod(media);
    const response = await request(`https://api.telegram.org/bot${destination.token}/${method}`, {
      method: "POST",
      headers: media ? undefined : { "content-type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      body: media ? upload(destination, post, media) :
        JSON.stringify({ ...post, chat_id: destination.chat, message_thread_id: destination.thread }),
    });
    const data = await response.json();
    if (response.ok && data?.ok === true && Number.isSafeInteger(data.result?.message_id) &&
        String(data.result?.chat?.id) === destination.chat) return { status: "sent", id: data.result.message_id };
    if (data?.ok !== false) return { status: "uncertain" };
    const code = data.error_code ?? response.status;
    if (code === 429) return { status: "retry", wait: retryDelay(data.parameters?.retry_after) };
    // Fall back only after an explicit media refusal, never on a lost response.
    if (media && refusedMedia(media, code, data.description) &&
        !data.parameters?.migrate_to_chat_id) return send(destination, post, request);
    if (code === 401 || code === 403 || code === 404 || data.parameters?.migrate_to_chat_id ||
        (code === 400 && /chat|thread|topic|rights/i.test(data.description))) return { status: "paused" };
    return code >= 500 ? { status: "retry", wait: 0 } : { status: "rejected" };
  } catch {
    // HTTP errors can carry the full URL. Never log or retry an ambiguous send.
    return { status: "uncertain" };
  }
}
