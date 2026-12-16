/** REQ-042: a port per project, stable across restarts, so browser drafts stay reachable. */
export async function stablePort(projectRealPath: string): Promise<number> {
  const bytes = new TextEncoder().encode(projectRealPath);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const n = new DataView(digest).getUint32(0, false);
  return 49152 + (n % 16384);
}
