// #17: the API Client against the real backend process keeps the DocumentStore contract.
import { ApiClient } from "../web/src/api-client.ts";
import { documentStoreContract } from "../web/test/document-store-contract.ts";
import { createFixture } from "../backend/test/git-fixture.ts";
import { startBackend } from "./backend-process.ts";

Deno.test("SUC-04, SUC-10: the API Client and the backend keep the DocumentStore contract", (t) =>
  documentStoreContract(t, async (documents, images) => {
    const f = await createFixture();
    for (const [path, content] of Object.entries(documents)) {
      await Deno.writeTextFile(`${f.clone}/${path}`, content);
    }
    for (const [path, bytes] of Object.entries(images)) {
      await Deno.mkdir(`${f.clone}/${path.slice(0, path.lastIndexOf("/"))}`, { recursive: true });
      await Deno.writeFile(`${f.clone}/${path}`, bytes);
    }
    f.git(f.clone, "add", ".");
    f.git(f.clone, "commit", "-q", "-m", "contract project");
    f.git(f.clone, "push", "-q");
    const backend = await startBackend(["serve", "--project", f.clone, "--port", "0"]);
    const origin = `http://127.0.0.1:${backend.port}`;
    const store = new ApiClient(backend.token, (input, init) => fetch(`${origin}${input}`, init));
    return {
      store,
      cleanup: async () => {
        await backend.stop();
        await f.cleanup();
      },
    };
    // SUC-11 and SUC-12 join once the backend takes new files (#77).
  }, { newFiles: false }));
