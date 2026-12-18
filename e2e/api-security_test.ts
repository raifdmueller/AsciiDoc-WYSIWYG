// BR-14, REQ-030, REQ-032, REQ-037, REQ-040: api-security.feature against the real process.
import { assert, assertEquals } from "@std/assert";
import { createFixture, type Fixture } from "../backend/test/git-fixture.ts";
import { type Backend, rawGet, startBackend } from "./backend-process.ts";

async function withBackend(
  fn: (b: Backend) => Promise<void>,
  prepare: (f: Fixture) => Promise<void> = () => Promise.resolve(),
) {
  const f = await createFixture();
  await prepare(f);
  const b = await startBackend(["serve", "--project", f.clone, "--port", "0"]);
  try {
    await fn(b);
  } finally {
    await b.stop();
    await f.cleanup();
  }
}

const code = (body: string) => JSON.parse(body.match(/\{.*\}/s)![0]).code;

Deno.test("api-security.feature: Only the loopback interface is used", () =>
  withBackend(async (b) => {
    const others = Deno.networkInterfaces().filter((i) =>
      !i.address.startsWith("127.") && i.address !== "::1" && !i.address.startsWith("fe80")
    );
    for (const i of [...others, { address: "::1" }]) {
      let connected = false;
      try {
        (await Deno.connect({ hostname: i.address, port: b.port })).close();
        connected = true;
      } catch {
        // refused or unreachable: expected
      }
      assert(!connected, `backend reachable on ${i.address}`);
    }
  }));

Deno.test("api-security.feature: Requests failing the access checks are rejected", () =>
  withBackend(async (b) => {
    const own = `127.0.0.1:${b.port}`;
    const auth = `Bearer ${b.token}`;
    const cases: [string, Record<string, string>, number, string][] = [
      ["no Authorization header", { host: own }, 401, "UNAUTHORIZED"],
      ["a wrong token", { host: own, authorization: "Bearer wrong" }, 401, "UNAUTHORIZED"],
      [
        'Host header "evil.example:8080"',
        { host: "evil.example:8080", authorization: auth },
        403,
        "FORBIDDEN_HOST",
      ],
      [
        'Origin header "https://evil.example"',
        { host: own, authorization: auth, origin: "https://evil.example" },
        403,
        "FORBIDDEN_ORIGIN",
      ],
    ];
    for (const [variation, headers, status, expected] of cases) {
      const res = await rawGet(b.port, "/api/v1/document?path=index.adoc", headers);
      assertEquals(res.status, status, variation);
      assertEquals(code(res.body), expected, variation);
    }
  }));

Deno.test("api-security.feature: Every response carries the security headers", () =>
  withBackend(async (b) => {
    for (const path of ["/", "/api/v1/status", "/api/v1/document?path=a.adoc"]) {
      const res = await rawGet(b.port, path, {
        host: `127.0.0.1:${b.port}`,
        authorization: `Bearer ${b.token}`,
        origin: `http://127.0.0.1:${b.port}`,
      });
      // REQ-127 replaces REQ-040 for the editor page itself.
      assertEquals(
        res.headers.get("content-security-policy"),
        path === "/"
          ? "default-src 'self'; script-src 'self'; img-src 'self' blob:; object-src 'none'; " +
            "form-action 'none'; worker-src 'none'; base-uri 'none'; frame-ancestors 'none'"
          : "default-src 'self'; base-uri 'none'; frame-ancestors 'none'",
        path,
      );
      if (path === "/") assertEquals(res.headers.get("cross-origin-opener-policy"), "same-origin");
      assertEquals(res.headers.get("referrer-policy"), "no-referrer", path);
      assertEquals(res.headers.get("x-content-type-options"), "nosniff", path);
      assertEquals(res.headers.get("access-control-allow-origin"), null, path);
    }
  }));

Deno.test("REQ-037: the token never appears in the log (start and rejected requests)", () =>
  withBackend(async (b) => {
    await rawGet(b.port, "/api/v1/status", {
      host: "evil.example",
      authorization: `Bearer ${b.token}`,
    });
    await rawGet(b.port, "/api/v1/status", {
      host: `127.0.0.1:${b.port}`,
      authorization: `Bearer ${b.token}x`,
    });
    await new Promise((r) => setTimeout(r, 100));
    assert(b.stderr().includes("rejected"), b.stderr());
    assert(!b.stderr().includes(b.token));
  }));

Deno.test("api-security.feature: Paths outside the allowed documents are rejected", () =>
  withBackend(
    async (b) => {
      const cases: [string, number][] = [
        ["../outside.adoc", 400],
        ["/etc/passwd", 400],
        [".git/config", 400],
        ["docs/readme.txt", 400],
        ["link-to-outside.adoc", 404],
        ["missing.adoc", 404],
      ];
      for (const [path, status] of cases) {
        const res = await rawGet(b.port, `/api/v1/document?path=${encodeURIComponent(path)}`, {
          host: `127.0.0.1:${b.port}`,
          authorization: `Bearer ${b.token}`,
        });
        assertEquals(res.status, status, path);
      }
    },
    async (f) => {
      await Deno.writeTextFile(`${f.dir}/outside.adoc`, "secret");
      await Deno.symlink(`${f.dir}/outside.adoc`, `${f.clone}/link-to-outside.adoc`);
    },
  ));
