/**
 * #172, REQ-015, SM-02: the lock a running request holds on the open document. `run` takes it
 * before the request starts and frees it when the request ends, also after a failure, and tells
 * the listener each time; nobody sets a flag by hand, so the text cannot stay editable by mistake.
 */

/**
 * `saving`: a save; a switch waits for it (`running`). `merging`: read-only like a save, but a
 * switch does not wait for it. `switching`: the chosen document loads.
 */
export type LockKind = "saving" | "merging" | "switching";

export class RequestLock {
  private readonly held: Record<LockKind, number> = { saving: 0, merging: 0, switching: 0 };
  private last: Promise<void> = Promise.resolve();

  constructor(private readonly changed: () => void) {}

  /** A save or a merge runs. */
  get saving(): boolean {
    return this.held.saving > 0 || this.held.merging > 0;
  }

  /** SM-02 Switching. */
  get switching(): boolean {
    return this.held.switching > 0;
  }

  /** SM-02: settles when the latest save has ended. */
  get running(): Promise<void> {
    return this.last;
  }

  /**
   * Takes the lock now, runs `work`, and frees the lock when it ends. A switch waiting on `running`
   * resumes only after the caller of a save has taken the outcome over: the reaction that settles
   * `running` is registered before the caller awaits the result, so the switch is queued behind it.
   */
  run<T>(kind: LockKind, work: () => Promise<T>): Promise<T> {
    this.held[kind]++;
    this.changed();
    const result = (async () => {
      try {
        return await work();
      } finally {
        this.held[kind]--;
        this.changed();
      }
    })();
    if (kind === "saving") this.last = result.then(() => {}, () => {});
    return result;
  }
}
