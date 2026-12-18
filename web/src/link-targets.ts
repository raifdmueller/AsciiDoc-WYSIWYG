/** REQ-124: link targets the editor marks, and web addresses that show a user name or password. */

const SCHEME = /^([A-Za-z][A-Za-z0-9+.-]*):/;
const USUAL_SCHEMES = new Set(["http", "https", "mailto"]);

/**
 * REQ-124: whether a target is neither a web or mail address nor relative: a rendered site may run
 * or open it (`javascript:`, `data:`, `file:` and any other scheme). A relative target has no
 * scheme before its first `/`, `?` or `#`.
 */
export function unusualTarget(target: string): boolean {
  const scheme = target.match(SCHEME)?.[1];
  if (scheme === undefined) return false;
  return !USUAL_SCHEMES.has(scheme.toLowerCase());
}

/** REQ-124, M-29: whether a web address has a user name or password before its host. */
export function hasCredentials(address: string): boolean {
  return /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#]*@/.test(address.trim());
}
