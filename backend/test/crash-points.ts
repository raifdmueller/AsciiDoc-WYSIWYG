/**
 * Retro of the R3 epic review (F-01, F-02): crash windows were tested only where someone thought
 * of them. `stoppable` wraps the working copy and the draft store so that the backend "stops"
 * after its k-th writing step: that step completes, and every later call on either never returns,
 * as when the process is killed. A test runs a flow once per k and checks a property after a
 * restart.
 */

/** Calls that change the working tree, the record, the index, HEAD or the remote. */
export const WRITING_STEPS = new Set([
  "write",
  "writeDraft",
  "push",
  "adoptPublish",
  "restoreDocument",
  "removePicture",
]);

export interface StopState {
  /** Writing steps still allowed; `Infinity` counts without stopping. */
  left: number;
  /** Writing steps done so far. */
  done: number;
  stopped: boolean;
}

const never = () => new Promise<never>(() => {});

/** `target` with every method routed through `state`: after the last allowed step, all hang. */
export function stoppable<T extends object>(target: T, state: StopState): T {
  return new Proxy(target, {
    get(obj, name, receiver) {
      const value = Reflect.get(obj, name, receiver);
      if (typeof value !== "function") return value;
      return async (...args: unknown[]) => {
        if (state.stopped) return never();
        const result = await value.apply(obj, args);
        if (WRITING_STEPS.has(String(name))) {
          state.done++;
          if (--state.left <= 0) state.stopped = true;
        }
        return result;
      };
    },
  });
}

/** Waits until `flow` settled or the backend stopped, whichever comes first. */
export async function untilStoppedOrDone(flow: Promise<unknown>, state: StopState) {
  let settled = false;
  flow.then(() => (settled = true), () => (settled = true));
  for (let i = 0; i < 500 && !settled && !state.stopped; i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  if (!settled && !state.stopped) throw new Error("flow neither finished nor stopped");
}
