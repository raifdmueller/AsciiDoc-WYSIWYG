/** `Writer.write` may write fewer bytes than given; this writes all of them. */
export async function writeFully(
  file: { write(p: Uint8Array): Promise<number> },
  bytes: Uint8Array,
): Promise<void> {
  let written = 0;
  while (written < bytes.length) {
    const n = await file.write(bytes.subarray(written));
    if (n <= 0) throw new Error("write made no progress");
    written += n;
  }
}
