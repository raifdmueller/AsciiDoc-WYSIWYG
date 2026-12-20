/**
 * Retro of #136: CI type-checks only the last commit of a pull request, so a commit in between
 * that imports a name before it exists passed unseen (be8469f). This script type-checks every
 * commit between `<base>` and `HEAD`, each in its own temporary worktree, and fails at the first
 * that does not pass `deno task check`. The last commit is left out: the `test` job checks it.
 *
 * Usage: deno run --allow-run --allow-read --allow-write scripts/check-commits.ts origin/main
 */

const git = async (...args: string[]) => {
  const out = await new Deno.Command("git", { args, stderr: "inherit" }).output();
  if (!out.success) throw new Error(`git ${args.join(" ")} failed`);
  return new TextDecoder().decode(out.stdout).trim();
};

/** The commits between `base` and `HEAD`, oldest first, without `HEAD` itself. */
export async function commitsBetween(base: string): Promise<string[]> {
  const list = await git("rev-list", "--reverse", `${base}..HEAD`);
  return list === "" ? [] : list.split("\n").slice(0, -1);
}

async function checks(commit: string): Promise<boolean> {
  const dir = await Deno.makeTempDir({ prefix: "aw-commit-" });
  try {
    await git("worktree", "add", "--detach", "--quiet", dir, commit);
    const out = await new Deno.Command("deno", { args: ["task", "check"], cwd: dir }).output();
    if (!out.success) console.error(new TextDecoder().decode(out.stderr));
    return out.success;
  } finally {
    await git("worktree", "remove", "--force", dir).catch(() => {});
    await Deno.remove(dir, { recursive: true }).catch(() => {});
  }
}

if (import.meta.main) {
  const base = Deno.args[0];
  if (base === undefined) {
    console.error("usage: check-commits.ts <base>");
    Deno.exit(2);
  }
  const commits = await commitsBetween(base);
  for (const commit of commits) {
    const subject = await git("log", "-1", "--format=%h %s", commit);
    if (!(await checks(commit))) {
      console.error(`type check fails at ${subject}`);
      Deno.exit(1);
    }
    console.log(`ok ${subject}`);
  }
  console.log(`${commits.length} earlier commits type-check`);
}
