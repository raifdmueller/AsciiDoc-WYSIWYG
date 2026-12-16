import { serve } from "./src/cli/serve.ts";

if (import.meta.main) {
  const code = await serve(Deno.args, {
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  });
  Deno.exit(code);
}
