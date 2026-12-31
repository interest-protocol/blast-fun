/** What is on screen about one viewer alone, by name, and how it goes. */
const theirs = new Map<string, () => void>();

/** Runs `forget` once this page's viewer signs out or another one takes their place. Answers how to take that back. */
export function whenViewerLeaves(name: string, forget: () => void): () => void {
  theirs.set(name, forget);
  return () => {
    if (theirs.get(name) === forget) theirs.delete(name);
  };
}

export function viewerLeft(): void {
  const all = [...theirs.values()];
  theirs.clear();
  for (const forget of all) forget();
}
