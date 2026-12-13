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

function readMix(): Mix {
  try {
    return parseMix(window.localStorage.getItem(KEY));
  } catch {
    return DEFAULT_MIX;
  }
}

export const soundMix = deviceStore<Mix>(readMix);

export function watchMix() {
  const update = (event: StorageEvent) => {
    if (event.key === KEY || event.key === null) soundMix.set(readMix());
  };
  window.addEventListener("storage", update);
  // A tab may have saved a mute between the suspended mixer's render and this effect.
  soundMix.forget(true);
  return () => window.removeEventListener("storage", update);
}

function mergeMix(current: Mix, change: Partial<Mix>): Mix {
  return { pack: change.pack ?? current.pack, channels: { ...current.channels, ...change.channels } };
}

export function saveMix(change: Partial<Mix>) {
  let mix: Mix;
  try {
    mix = mergeMix(parseMix(window.localStorage.getItem(KEY)), change);
    window.localStorage.setItem(KEY, JSON.stringify(mix));
  } catch {
    // Keep the choice in this page when private browsing denies storage.
    mix = mergeMix(soundMix.get(), change);
  }
  soundMix.set(mix);
}
