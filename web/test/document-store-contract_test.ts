// #17: the demo's DocumentStore passes the contract every adapter passes.
import { DemoStore } from "../src/demo/demo-store.ts";
import { documentStoreContract } from "./document-store-contract.ts";

Deno.test("SUC-04, SUC-10 to SUC-12: the demo store keeps the DocumentStore contract", (t) =>
  documentStoreContract(
    t,
    (documents, images) =>
      Promise.resolve({
        store: new DemoStore(documents, "demo", images),
        cleanup: () => Promise.resolve(),
      }),
    { newFiles: true },
  ));
