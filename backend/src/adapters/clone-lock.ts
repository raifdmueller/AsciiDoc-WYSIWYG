/**
 * BR-84, BR-94, SUC-01-R3, #19: one backend per clone. The save queue lives in one process, so two
 * backends on the same clone could interleave their Git calls. The lock is an operating-system
 * lock on `asciidoc-wysiwyg/serve.lock` under the Git directory: the system releases it when the
 * process ends, however it ends, so a lock left by a stopped backend is taken over without
 * guessing from a process ID (BR-94). The file names the holder's process ID for the message.
 */

export type CloneLock =
  | { ok: true; release(): Promise<void> }
  /** `holder` is the process ID the file names, or null if it cannot be read. */
  | { ok: false; holder: number | null };

export async function acquireCloneLock(path: string): Promise<CloneLock> {
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  await Deno.mkdir(path.slice(0, slash), { recursive: true });
  const file = await Deno.open(path, { read: true, write: true, create: true });
  if (!(await file.tryLock(true))) {
    file.close();
    return { ok: false, holder: await holderOf(path) };
  }
  await file.truncate(0);
  await file.write(new TextEncoder().encode(JSON.stringify({ pid: Deno.pid })));
  await file.syncData();
  return {
    ok: true,
    // The file stays: removing it would let one process lock the deleted file while another
    // creates a new one. The next start takes the unlocked file over (BR-94).
    release: async () => {
      await file.unlock().catch(() => {});
      file.close();
    },
  };
}

/** The process ID in the file; null when the file cannot be read (Windows keeps it locked). */
async function holderOf(path: string): Promise<number | null> {
  try {
    const pid = JSON.parse(await Deno.readTextFile(path))?.pid;
    return Number.isSafeInteger(pid) ? pid : null;
  } catch {
    return null;
  }
}
