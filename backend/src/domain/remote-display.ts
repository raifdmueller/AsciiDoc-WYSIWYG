/**
 * T-029, SUC-16, SUC-17: the remote as the note for a developer names it. An allow-list keeps only
 * the host and the path, so no user name, password or token in the configured URL reaches a note,
 * a log line or an answer.
 */

export const LOCAL_FOLDER = "a local folder";
/** A URL with a scheme but no host: nothing in it is safe to show. */
export const UNNAMED_REMOTE = "a remote";

const UNPRINTABLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** The remote URL as read raw from `git config`, shown by the allow-list of T-029. */
export function displayRemote(url: string): string {
  const clean = url.replace(UNPRINTABLE, "").trim();
  // A remote helper's `<transport>::<address>`: only the address can name a host.
  const helper = /^[A-Za-z][A-Za-z0-9+.-]*::(.*)$/s.exec(clean);
  if (helper) return displayRemote(helper[1]);
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/(.*)$/s.exec(clean);
  if (scheme) return schemeUrl(scheme[1].toLowerCase(), scheme[2]);
  if (isLocalPath(clean)) return LOCAL_FOLDER;
  return scpLike(clean);
}

function schemeUrl(scheme: string, rest: string): string {
  if (scheme === "file") return LOCAL_FOLDER;
  const withoutQuery = rest.replace(/[?#].*$/s, "");
  const slash = withoutQuery.indexOf("/");
  const authority = slash < 0 ? withoutQuery : withoutQuery.slice(0, slash);
  const path = slash < 0 ? "" : withoutQuery.slice(slash);
  const host = authority.slice(authority.lastIndexOf("@") + 1).replace(/:\d*$/, "");
  return host === "" ? UNNAMED_REMOTE : host + path;
}

/** Git reads a URL without `://` as a local path unless a colon comes before the first slash. */
function isLocalPath(url: string): boolean {
  if (/^[A-Za-z]:[\\/]/.test(url) || /^[/\\.~]/.test(url)) return true;
  const colon = url.indexOf(":");
  const slash = url.indexOf("/");
  return colon < 0 || (slash >= 0 && slash < colon);
}

/** `[user@]host:path` shows as `host:path`. */
function scpLike(url: string): string {
  const slash = url.indexOf("/");
  const head = slash < 0 ? url : url.slice(0, slash);
  const rest = url.slice(head.lastIndexOf("@") + 1);
  const colon = rest.indexOf(":");
  return colon <= 0 ? LOCAL_FOLDER : rest;
}
