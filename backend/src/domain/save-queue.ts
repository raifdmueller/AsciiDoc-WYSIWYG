/**
 * REQ-031, ARCH-12: the requests that change the clone or the remote run one after another, in
 * the order they came; at most MAX_WAITING_SAVES wait behind the running one.
 */

/** ARCH-12: saves waiting behind the running one. */
export const MAX_WAITING_SAVES = 8;

export class SaveQueue {
  private tail: Promise<unknown> = Promise.resolve();
  private waiting = 0;

  /** ARCH-12: no further request fits into the queue; checked before a request body is read. */
  get isBusy(): boolean {
    return this.waiting >= MAX_WAITING_SAVES;
  }

  /** Runs `task` after every earlier one; a failed task does not stop the ones behind it. */
  run<T>(task: () => Promise<T>): Promise<T> {
    this.waiting++;
    const run = this.tail.then(() => {
      this.waiting--;
      return task();
    });
    this.tail = run.catch(() => {});
    return run;
  }
}
