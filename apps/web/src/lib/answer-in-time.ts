/** `ask`'s answer, or a failure that says `late` once `limitMs` has passed: nobody waits on it without end. */
export function answerInTime<Answer>(ask: () => Promise<Answer>, limitMs: number, late: string): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(late)), limitMs);
    ask().finally(() => clearTimeout(timer)).then(resolve, reject);
  });
}
