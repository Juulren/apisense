// Android may recreate the screen (a new font size, a new language, "don't keep
// activities") while the JavaScript engine stays alive. The new screen tree then
// opens the same encrypted database while the old one is still closing it, and
// SQLite refuses. What is being closed lives here, outside any component, so the
// next opening can wait for it.
let closing: Promise<unknown> = Promise.resolve();

/** Notes work that must end before the data can be opened again. */
export function releaseLater(...work: (Promise<unknown> | undefined)[]) {
  closing = Promise.allSettled([closing, ...work]);
}
export const released = () => closing;

/** Runs `work` the first time only; later calls get that same promise. */
export function once<T>(work: () => Promise<T>) {
  let result: Promise<T> | undefined;
  return () => (result ??= work());
}

/** Waits for `work`, but never longer than `ms`: a hung request must not block the app. */
export async function atMost(work: Promise<unknown>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    work,
    new Promise<void>((done) => {
      timer = setTimeout(done, ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** An error as it may be logged: the database key is 64 hex digits and must never appear. */
export const safeErrorText = (error: unknown) =>
  `${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`
    .replace(/[0-9a-f]{64}/gi, "<oculto>")
    .slice(0, 300);
