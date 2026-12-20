/**
 * T-029, SUC-16, SUC-17: the remote as the note for a developer names it. An allow-list keeps only
 * the host and the path, so no user name, password or token in the configured URL reaches a note,
 * a log line or an answer.
 */

export const LOCAL_FOLDER = "a local folder";
/** A URL with a scheme but no host: nothing in it is safe to show. */
export const UNNAMED_REMOTE = "a remote";

const UNPRINTABLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/**
 * A URL with a scheme, matched as a whole: optional user information without `/ ? # @`, a host
 * name or bracketed address, an optional numeric port, a path without `@` or `:`, and an optional
 * query or fragment that is dropped. Anything else shows as UNNAMED_REMOTE (#134 review S-01).
 */
const SCHEME_URL =
  /^([a-z][a-z0-9+.-]*):\/\/(?:[^@/?#\s]*@)?([a-z0-9.-]+|\[[0-9a-f:.]+\])(?::\d*)?(\/[^?#\s@:]*)?(?:[?#].*)?$/is;
/** `[user@]host:path`, with a user name and a path that hold no `@`, `:` or blank. */
const SCP_LIKE = /^(?:[^@\s/:]+@)?([a-z0-9.-]+):([^\s@:]*)$/i;
/** A remote helper's `<transport>::<address>`: only an address with a scheme can name a host. */
const HELPER = /^[a-z][a-z0-9+.-]*::(.*)$/is;

/** The remote URL as read raw from `git config`, shown by the allow-list of T-029. */
export function displayRemote(url: string): string {
  const clean = url.replace(UNPRINTABLE, "").trim();
  const helper = HELPER.exec(clean);
  if (helper) return SCHEME_URL.test(helper[1]) ? displayRemote(helper[1]) : UNNAMED_REMOTE;
  const scheme = SCHEME_URL.exec(clean);
  if (scheme) {
    return scheme[1].toLowerCase() === "file" ? LOCAL_FOLDER : scheme[2] + (scheme[3] ?? "");
  }
  if (/^file:/i.test(clean) || isLocalPath(clean)) return LOCAL_FOLDER;
  // A scheme URL the pattern refused, such as a host with `_`, never falls through to `host:path`,
  // which would keep its query and fragment (security re-check of #136, S-3).
  if (clean.includes("://")) return UNNAMED_REMOTE;
  const scp = SCP_LIKE.exec(clean);
  return scp ? `${scp[1]}:${scp[2]}` : UNNAMED_REMOTE;
}

/** Git reads a URL without `://` as a local path unless a colon comes before the first slash. */
export function isLocalPath(url: string): boolean {
  if (/^[A-Za-z]:[\\/]/.test(url) || /^[/\\.~]/.test(url)) return true;
  const colon = url.indexOf(":");
  const slash = url.indexOf("/");
  return colon < 0 || (slash >= 0 && slash < colon);
}
