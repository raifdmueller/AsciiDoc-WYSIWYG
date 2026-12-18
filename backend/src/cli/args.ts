/** Options of `asciidoc-wysiwyg serve` (SUC-01, SUC-01-R3). */
import { isMode, type Mode, MODES } from "../../../shared/mode.ts";

export interface ServeOptions {
  project?: string;
  port?: number;
  doc?: string;
  mode: Mode;
}

export type ParsedArgs =
  | { ok: true; options: ServeOptions }
  | { ok: true; help: true }
  | { ok: true; version: true }
  /** BR-57: an unknown mode exits with 2; every other wrong argument with 1, as in R0. */
  | { ok: false; message: string; exitCode: 1 | 2 };

export const USAGE =
  "usage: asciidoc-wysiwyg serve [--project <dir>] [--port <n>] [--doc <path>] [--mode wiki|git]";

const VALUE_OPTIONS = ["--project", "--port", "--doc", "--mode"] as const;
type ValueOption = typeof VALUE_OPTIONS[number];

export function parseServeArgs(argv: string[]): ParsedArgs {
  if (argv.some((a) => a === "--help" || a === "-h")) return { ok: true, help: true };
  if (argv.includes("--version")) return { ok: true, version: true };
  const [command, ...rest] = argv;
  if (command !== "serve") return { ok: false, message: "unknown or missing command", exitCode: 1 };

  const values = new Map<ValueOption, string>();
  for (let i = 0; i < rest.length; i++) {
    const [name, inline] = splitOption(rest[i]);
    if (!isValueOption(name)) {
      return { ok: false, message: `unknown argument ${rest[i]}`, exitCode: 1 };
    }
    if (values.has(name)) return { ok: false, message: `${name} given twice`, exitCode: 1 };
    const value = inline ?? rest[++i];
    if (value === undefined || value === "") {
      return { ok: false, message: `${name} needs a value`, exitCode: 1 };
    }
    values.set(name, value);
  }
  return toOptions(values);
}

function toOptions(values: Map<ValueOption, string>): ParsedArgs {
  const mode = values.get("--mode") ?? "wiki";
  if (!isMode(mode)) {
    return { ok: false, message: `--mode must be ${MODES.join(" or ")}, not ${mode}`, exitCode: 2 };
  }
  const options: ServeOptions = { mode };
  const port = values.get("--port");
  if (port !== undefined) {
    if (!/^\d{1,5}$/.test(port) || Number(port) > 65535) {
      return { ok: false, message: "--port must be an integer from 0 to 65535", exitCode: 1 };
    }
    options.port = Number(port);
  }
  const project = values.get("--project");
  if (project !== undefined) options.project = project;
  const doc = values.get("--doc");
  if (doc !== undefined) options.doc = doc;
  return { ok: true, options };
}

function splitOption(arg: string): [string, string | undefined] {
  const eq = arg.indexOf("=");
  return arg.startsWith("--") && eq > 0 ? [arg.slice(0, eq), arg.slice(eq + 1)] : [arg, undefined];
}

function isValueOption(name: string): name is ValueOption {
  return (VALUE_OPTIONS as readonly string[]).includes(name);
}
