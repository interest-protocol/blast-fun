import { PublicError } from "#web/lib/errors.ts";
import { isEmptyPublishCheckpoint } from "./create/create-publish-storage.ts";

/** A draft restored under a different menu wallet still belongs to the wallet that started publishing. */
export function pendingPublishCreator(storage: Storage, kind: "create" | "launch", draftId: string): string | null {
  const prefix = `blast:${kind}:publish:v1:`;
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key?.startsWith(prefix) || !key.endsWith(`:${draftId}`)) continue;
    const creator = key.slice(prefix.length, -(draftId.length + 1));
    const raw = storage.getItem(key);
    if (raw && !isEmptyPublishCheckpoint(raw)) return creator;
  }
  return null;
}

export function publishWithDraftLock<T>(kind: "create" | "launch", draftId: string, address: string, publish: () => Promise<T>): Promise<T> {
  return navigator.locks.request(`blast:${kind}:publish:${draftId}`, { ifAvailable: true }, async (lock) => {
    if (!lock) throw new PublicError("This draft is already publishing in another tab. Finish there first.", { code: "publish_in_progress" });
    const creator = pendingPublishCreator(window.localStorage, kind, draftId);
    if (creator && creator !== address) throw new PublicError("Switch to the wallet that started publishing to resume this draft.", { code: "publish_in_progress" });
    return publish();
  });
}
