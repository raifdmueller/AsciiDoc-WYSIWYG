/**
 * UC-06, REQ-068, REQ-087: the documents of SUC-06 as a folder tree, without the DOM. Names are
 * `Map` keys, so a folder called `__proto__` is an ordinary folder.
 */

export type TreeKey = `${"folder" | "document"}:${string}`;

/** One visible row: a folder or a document at its depth, with its state. */
export interface TreeRow {
  key: TreeKey;
  kind: "folder" | "document";
  /** The folder's or document's path, without a trailing slash. */
  path: string;
  name: string;
  depth: number;
  /** Folders: shown open. */
  open: boolean;
  /** Documents: a draft exists (UC-06 3c). */
  draft: boolean;
}

/** What the writer sees: the open folders, the filter text, and the documents with drafts. */
export interface TreeView {
  expanded: ReadonlySet<string>;
  filter: string;
  drafts: ReadonlySet<string>;
}

/** The effect of a key in the tree (WAI-ARIA tree pattern); null: the key does nothing. */
export type TreeMove =
  | { focus: TreeKey }
  | { expand: string }
  | { collapse: string }
  | { choose: string }
  | null;

interface Folder {
  folders: Map<string, Folder>;
  documents: Map<string, string>;
}

const emptyFolder = (): Folder => ({ folders: new Map(), documents: new Map() });

export const treeKey = (kind: TreeRow["kind"], path: string): TreeKey => `${kind}:${path}`;

/** The folders that lead to `path`, outermost first. */
export function foldersTo(path: string): Set<string> {
  const parts = path.split("/").slice(0, -1);
  return new Set(parts.map((_, i) => parts.slice(0, i + 1).join("/")));
}

/** By name, ignoring case; ties by the exact name, so the order never depends on the locale. */
function byName(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0;
}

export class DocTree {
  private constructor(private readonly root: Folder) {}

  static from(paths: readonly string[]): DocTree {
    const root = emptyFolder();
    for (const path of paths) {
      const parts = path.split("/");
      let folder = root;
      for (const part of parts.slice(0, -1)) {
        let next = folder.folders.get(part);
        if (next === undefined) folder.folders.set(part, next = emptyFolder());
        folder = next;
      }
      folder.documents.set(parts[parts.length - 1], path);
    }
    return new DocTree(root);
  }

  /**
   * REQ-068: folders first, then documents, each by name. Without a filter, the folders in
   * `expanded` are open. With one, only documents whose path contains it (ignoring case) are shown,
   * with the folders that lead to them open.
   */
  rows(view: TreeView): TreeRow[] {
    const needle = view.filter.trim().toLowerCase();
    const rows: TreeRow[] = [];
    const walk = (folder: Folder, prefix: string, depth: number): boolean => {
      let any = false;
      for (const name of [...folder.folders.keys()].sort(byName)) {
        const path = prefix + name;
        const at = rows.length;
        const row: TreeRow = {
          key: treeKey("folder", path),
          kind: "folder",
          path,
          name,
          depth,
          open: needle !== "" || view.expanded.has(path),
          draft: false,
        };
        rows.push(row);
        const inside = row.open ? walk(folder.folders.get(name)!, `${path}/`, depth + 1) : false;
        if (needle !== "" && !inside) rows.length = at;
        else any = true;
      }
      for (const name of [...folder.documents.keys()].sort(byName)) {
        const path = folder.documents.get(name)!;
        if (needle !== "" && !path.toLowerCase().includes(needle)) continue;
        rows.push({
          key: treeKey("document", path),
          kind: "document",
          path,
          name,
          depth,
          open: false,
          draft: view.drafts.has(path),
        });
        any = true;
      }
      return any;
    };
    walk(this.root, "", 0);
    return rows;
  }

  /** REQ-068: what a key does on the focused row; without a focus, any arrow key focuses the first. */
  key(rows: readonly TreeRow[], focus: TreeKey | null, key: string): TreeMove {
    if (rows.length === 0) return null;
    const index = rows.findIndex((r) => r.key === focus);
    const to = (i: number): TreeMove => i < 0 || i >= rows.length ? null : { focus: rows[i].key };
    if (index < 0) return key.startsWith("Arrow") || key === "Home" ? to(0) : null;
    const row = rows[index];
    switch (key) {
      case "ArrowDown":
        return to(index + 1);
      case "ArrowUp":
        return to(index - 1);
      case "Home":
        return to(0);
      case "End":
        return to(rows.length - 1);
      case "ArrowRight":
        if (row.kind !== "folder") return null;
        // An open folder always shows at least one row inside it.
        return row.open ? to(index + 1) : { expand: row.path };
      case "ArrowLeft": {
        if (row.kind === "folder" && row.open) return { collapse: row.path };
        for (let i = index - 1; i >= 0; i--) if (rows[i].depth < row.depth) return to(i);
        return null;
      }
      case "Enter":
        if (row.kind === "document") return { choose: row.path };
        return row.open ? { collapse: row.path } : { expand: row.path };
      default:
        return null;
    }
  }
}
