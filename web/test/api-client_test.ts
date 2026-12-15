// SUC-02: the API Client maps HTTP outcomes to connections; DTOs stay inside.
import { assertEquals } from "@std/assert";
import { ApiClient } from "../src/api-client.ts";

const respond = (status: number, body: unknown = {}): typeof fetch => (_input, init) => {
  assertEquals(new Headers(init?.headers).get("authorization"), "Bearer tok");
  return Promise.resolve(new Response(JSON.stringify(body), { status }));
};

Deno.test("SUC-02: 200 maps the status DTO", async () => {
  const client = new ApiClient(
    "tok",
    respond(200, { version: "0.1.0", mode: "wiki", project: { name: "my-docs" } }),
  );
  assertEquals(await client.connect(), { ok: true, projectName: "my-docs", mode: "wiki" });
});

Deno.test("SUC-02: 401 and 403 mean the link was rejected", async () => {
  for (const status of [401, 403]) {
    assertEquals(await new ApiClient("tok", respond(status)).connect(), {
      ok: false,
      reason: "rejected",
    });
  }
});

Deno.test("SUC-02: network failure and 5xx mean unreachable", async () => {
  const failing: typeof fetch = () => Promise.reject(new TypeError("network"));
  assertEquals(await new ApiClient("tok", failing).connect(), { ok: false, reason: "unreachable" });
  assertEquals(await new ApiClient("tok", respond(500)).connect(), {
    ok: false,
    reason: "unreachable",
  });
});
