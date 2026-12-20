// BR-52, T-029: the note for a developer names the remote without user name, password or token.
import { assertEquals } from "@std/assert";
import { displayRemote } from "../src/domain/remote-display.ts";

Deno.test("T-029: https and ssh URLs show host and path only", () => {
  const cases: Record<string, string> = {
    "https://github.com/acme/docs.git": "github.com/acme/docs.git",
    "https://alice:s3cret@github.com/acme/docs.git": "github.com/acme/docs.git",
    "https://ghp_TOKEN123@github.com/acme/docs.git": "github.com/acme/docs.git",
    "https://x-access-token:abc@git.example.com:8443/a/b?private_token=abc#frag":
      "git.example.com/a/b",
    "ssh://git@git.example.com:2222/team/docs.git": "git.example.com/team/docs.git",
    "git+ssh://bob@host.example/repo": "host.example/repo",
    "http://user:pw@intranet/docs": "intranet/docs",
    "git://git.example.com/docs.git": "git.example.com/docs.git",
  };
  for (const [url, shown] of Object.entries(cases)) assertEquals(displayRemote(url), shown, url);
});

Deno.test("T-029: user@host:path shows host:path", () => {
  assertEquals(displayRemote("git@github.com:acme/docs.git"), "github.com:acme/docs.git");
  assertEquals(displayRemote("github.com:acme/docs.git"), "github.com:acme/docs.git");
  // A user part with a colon is no user name Git would read; nothing of it is shown.
  assertEquals(displayRemote("alice:pw@host:team/docs"), "a remote");
});

Deno.test("T-029: a remote helper's address is shown, not its transport's credentials", () => {
  assertEquals(
    displayRemote("codecommit::https://alice:s3cret@git.example.com/repo"),
    "git.example.com/repo",
  );
  assertEquals(displayRemote("ssh://git@[::1]:22/repo"), "[::1]/repo");
  // A helper whose address is a command names no host, and no local folder either.
  assertEquals(displayRemote("ext::git-remote-foo"), "a remote");
});

Deno.test("T-029: a local path shows as a local folder", () => {
  for (
    const url of [
      "/srv/git/docs.git",
      "../docs.git",
      "file:///srv/git/docs.git",
      "C:\\git\\docs",
      "C:/git/docs",
      "docs.git",
    ]
  ) {
    assertEquals(displayRemote(url), "a local folder", url);
  }
});

Deno.test("T-029, invariant: no user name, password or token survives, whatever the form", () => {
  const secrets = ["alice", "s3cret", "TOKEN123", "abc"];
  const urls = [
    "https://alice:s3cret@h/p",
    "https://TOKEN123@h/p",
    "ssh://alice@h/p",
    "alice@h:p",
    "https://h/p?token=TOKEN123",
    "https://h/p#abc",
    "https://alice:s3cret@h:99/p?x=abc",
    "weird://alice:s3cret@",
    "https://alice:s3cret@/",
    "https://alice@corp:s3cret@h/p",
    // #134 review S-01: a password with an unencoded / # ? @ : or a remote helper's command.
    "https://alice:s3c/ret@h/p",
    "https://alice:s3c#ret@h/p",
    "https://alice:s3c?ret@h/p",
    "https://alice:s3c:ret@h/p",
    "alice:s3c/ret@h:p",
    "ext::sh -c 'curl http://alice:s3cret@h/x'",
    "https://h/a@alice:s3cret",
    "h:team/alice:s3cret@x",
    // Security re-check of #136, S-3: a host Git accepts but the URL pattern does not.
    "https://git_srv.corp/o/r.git?private_token=TOKEN123",
    "https://b%C3%BCcher.example/r.git#abc",
    "https://bücher.example/r.git?t=TOKEN123",
  ];
  for (const url of urls) {
    const shown = displayRemote(url);
    for (const secret of secrets) {
      assertEquals(shown.includes(secret), false, `${url} -> ${shown}`);
    }
  }
});

Deno.test("T-029: a URL without a host names no part of itself", () => {
  assertEquals(displayRemote("https://alice:s3cret@/"), "a remote");
  assertEquals(displayRemote("weird://token@"), "a remote");
});

Deno.test("BR-121: control and format characters never reach the note", () => {
  assertEquals(displayRemote("https://host/a\u202eb\u0007c"), "host/abc");
});

Deno.test("T-029: a URL with a scheme that the pattern does not match names no part of itself", () => {
  assertEquals(displayRemote("https://git_srv.corp/o/r.git?private_token=X"), "a remote");
  assertEquals(displayRemote("https://bücher.example/r.git"), "a remote");
});
