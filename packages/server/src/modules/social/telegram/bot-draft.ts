import { randomInt } from "node:crypto";

export type SendMessageDraft = (sender: string, draftId: number, text: string) => Promise<void>;

/** One transient private preview per response. Never enqueue stale intermediate frames. */
export function createDraft(
  sender: string,
  send: SendMessageDraft,
  permitted: () => Promise<boolean>,
) {
  const id = randomInt(1, 2 ** 31);
  let closed = false;
  let pending: Promise<void> | undefined;
  let last: string | undefined;
  let next = 0;

  async function publish(text: string) {
    try {
      if (!(await permitted()) || closed) {
        closed = true;
        return;
      }
      next = Date.now() + 1_000;
      last = text;
      await send(sender, id, text);
    } catch {
      // The final sendMessage has an independent authorization check.
      closed = true;
    }
  }

  async function draft(text: string) {
    if (closed || pending || Date.now() < next) {
      return;
    }
    const bounded = text.slice(0, 4096).replace(/[\uD800-\uDBFF]$/, "");
    if (bounded !== last) {
      pending = publish(bounded);
      await pending;
      pending = undefined;
    }
  }

  async function finish() {
    closed = true;
    await pending;
  }

  return { draft, finish };
}
