// Test fixture: a bare "remote" and a clone whose branch tracks it.
import { execFileSync } from "node:child_process";

export interface Fixture {
  dir: string;
  remote: string;
  clone: string;
  git(cwd: string, ...args: string[]): string;
  cleanup(): Promise<void>;
}

const ENV = {
  ...Object.fromEntries(Object.entries(Deno.env.toObject()).filter(([k]) => !/^GIT_/i.test(k))),
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.invalid",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: Deno.build.os === "windows" ? "NUL" : "/dev/null",
};

export async function createFixture(): Promise<Fixture> {
  const dir = await Deno.realPath(await Deno.makeTempDir({ prefix: "aw-test-" }));
  const remote = `${dir}/remote.git`;
  const clone = `${dir}/docs`;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, env: ENV, encoding: "utf8" }).trim();
  git(dir, "init", "--bare", "--initial-branch=main", remote);
  git(dir, "clone", "--quiet", remote, clone);
  // BR-07: the backend commits with the identity configured in the working copy.
  git(clone, "config", "user.name", "Writer Test");
  git(clone, "config", "user.email", "writer@example.invalid");
  await Deno.writeTextFile(`${clone}/index.adoc`, "= Title\n\nFirst paragraph.\n");
  git(clone, "add", "index.adoc");
  git(clone, "commit", "--quiet", "-m", "init");
  git(clone, "push", "--quiet", "-u", "origin", "HEAD:main");
  return { dir, remote, clone, git, cleanup: () => Deno.remove(dir, { recursive: true }) };
}
