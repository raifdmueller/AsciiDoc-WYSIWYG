/**
 * Test fixture: a bare remote that refuses pushes to one branch with a reason of the test's choice,
 * as a protected branch of a Git host does (UC-14 5a). Git sends that branch's commands to the
 * `proc-receive` hook, which answers `ng <ref> <reason>`; the push then reports
 * `[remote rejected] (<reason>)`. Other branches are received as usual.
 */

const HOOK_SCRIPT = new URL("./proc-receive-hook.ts", import.meta.url);

/** Makes `remote` refuse pushes to `branch` with `reason` (one line; control characters allowed). */
export async function refusePushes(
  git: (cwd: string, ...args: string[]) => string,
  remote: string,
  branch: string,
  reason: string,
) {
  git(remote, "config", "receive.procReceiveRefs", `refs/heads/${branch}`);
  await Deno.writeTextFile(`${remote}/refusal-reason`, reason);
  const hook = `${remote}/hooks/proc-receive`;
  const script = decodeURIComponent(HOOK_SCRIPT.pathname);
  await Deno.writeTextFile(
    hook,
    `#!/bin/sh\nexec "${Deno.execPath()}" run --quiet --no-config --allow-read "${script}" "${remote}/refusal-reason"\n`,
  );
  await Deno.chmod(hook, 0o755);
}
