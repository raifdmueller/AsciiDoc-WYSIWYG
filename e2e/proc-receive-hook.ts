/**
 * The `proc-receive` hook of `refusing-remote.ts`: speaks Git's pkt-line protocol on standard input
 * and output and refuses every command it gets with the reason in the file named by its argument.
 */
const enc = new TextEncoder();
const dec = new TextDecoder();
const reason = Deno.readTextFileSync(Deno.args[0]);
let buffered = new Uint8Array(0);
const chunk = new Uint8Array(65536);

function readExact(n: number): Uint8Array {
  while (buffered.length < n) {
    const read = Deno.stdin.readSync(chunk);
    if (read === null) throw new Error("proc-receive: input ended");
    const next = new Uint8Array(buffered.length + read);
    next.set(buffered);
    next.set(chunk.subarray(0, read), buffered.length);
    buffered = next;
  }
  const out = buffered.slice(0, n);
  buffered = buffered.slice(n);
  return out;
}

/** One pkt-line's payload, or null for a flush packet. */
function readPacket(): string | null {
  const length = parseInt(dec.decode(readExact(4)), 16);
  return length === 0 ? null : dec.decode(readExact(length - 4));
}

function readUntilFlush(): string[] {
  const lines: string[] = [];
  for (let line = readPacket(); line !== null; line = readPacket()) lines.push(line);
  return lines;
}

function write(text: string) {
  const bytes = enc.encode(text);
  Deno.stdout.writeSync(enc.encode((bytes.length + 4).toString(16).padStart(4, "0")));
  Deno.stdout.writeSync(bytes);
}

const flush = () => Deno.stdout.writeSync(enc.encode("0000"));

readUntilFlush();
write("version=1\n");
flush();
for (const command of readUntilFlush()) {
  const ref = command.trim().split(" ")[2];
  write(`ng ${ref} ${reason}\n`);
}
flush();
