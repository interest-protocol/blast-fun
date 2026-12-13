import { deviceStore } from "#web/components/ui-libraries/device-store.ts";
import { DEFAULT_MIX, PACKS, type Mix } from "./sound-packs.ts";

const KEY = "blast.soundMix";

export function parseMix(raw: string | null): Mix {
  try {
    const data = JSON.parse(raw ?? "null");
    const pack = PACKS.find(name => name === data?.pack) ?? DEFAULT_MIX.pack;
    const channels = Object.fromEntries(Object.entries(data?.channels ?? {}).filter(([, value]) => typeof value === "boolean"));
    return { pack, channels };
  } catch {
    return DEFAULT_MIX;
  }
}

export const soundMix = deviceStore<Mix>(() => {
  try {
    return parseMix(window.localStorage.getItem(KEY));
  } catch {
    return DEFAULT_MIX;
  }
});

export function saveMix(mix: Mix) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(mix));
  } catch {
    // Keep the choice in this page when private browsing denies storage.
  }
  soundMix.set(mix);
}
