let settle: () => void;
const up = new Promise<void>((resolve) => { settle = resolve; });

/** `up` settles once the messages' place is on the page. One sent before that waits for it, however long: a message that must not come late asks this first. */
export const toastRegion = { up, isUp: () => settle() };
