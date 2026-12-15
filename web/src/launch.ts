/** Reads the launch parameters from the URL fragment (SUC-01) and keeps the token out of the address bar (SEC-06). */

export interface TokenStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface Launch {
  token: string | null;
  doc: string | null;
  /** The fragment to show in the address bar: everything except the token. */
  cleanFragment: string;
}

export function readLaunch(fragment: string, storage: TokenStorage): Launch {
  const params = new URLSearchParams(fragment.replace(/^#/, ""));
  const fromLink = params.get("token");
  if (fromLink) storage.setItem("token", fromLink);
  params.delete("token");
  const rest = params.toString().replace(/\+/g, "%20");
  return {
    token: fromLink || storage.getItem("token"),
    doc: params.get("doc"),
    cleanFragment: rest === "" ? "" : `#${rest}`,
  };
}
