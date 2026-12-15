/**
 * HTTP API (arc42 chapter 5): serves the editor page and /api/v1.
 * Access checks run before routing (REQ-032); every response carries the security headers (REQ-040).
 * DTOs are created here and never leave this module.
 */
import type { ErrorCode, ErrorDto, StatusDto } from "../../../shared/api.ts";
import { checkAccess } from "./access.ts";

export interface Asset {
  body: Uint8Array<ArrayBuffer>;
  contentType: string;
}

/** The files of the editor page; only names in STATIC_ROUTES are ever requested. */
export interface AssetSource {
  get(name: string): Promise<Asset | null>;
}

export interface BackendStatus {
  version: string;
  mode: "wiki";
  projectName: string;
}

export interface HandlerConfig {
  port: number;
  token: string;
  status: BackendStatus;
  assets: AssetSource;
  log: (line: string) => void;
}

const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy": "default-src 'self'; base-uri 'none'; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

const STATIC_ROUTES: Record<string, string> = {
  "/": "index.html",
  "/app.js": "app.js",
  "/app.css": "app.css",
};

export function createHandler(cfg: HandlerConfig): (req: Request) => Promise<Response> {
  return async (req) => {
    const url = new URL(req.url);
    const isApi = url.pathname.startsWith("/api/");
    const access = checkAccess(
      {
        host: req.headers.get("host"),
        origin: req.headers.get("origin"),
        authorization: req.headers.get("authorization"),
      },
      cfg,
      isApi,
    );
    if (!access.ok) {
      cfg.log(`rejected ${req.method} ${url.pathname} ${access.status} ${access.code}`);
      return error(access.status, access.code, "access denied");
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      return error(405, "INVALID_REQUEST", "method not allowed", { allow: "GET" });
    }
    if (isApi) return api(url, cfg);
    return await staticFile(url, cfg.assets);
  };
}

function api(url: URL, cfg: HandlerConfig): Response {
  if (url.pathname === "/api/v1/status") {
    const dto: StatusDto = {
      version: cfg.status.version,
      mode: cfg.status.mode,
      project: { name: cfg.status.projectName },
    };
    return json(200, dto);
  }
  return error(404, "NOT_FOUND", "no such route");
}

async function staticFile(url: URL, assets: AssetSource): Promise<Response> {
  const name = Object.hasOwn(STATIC_ROUTES, url.pathname) ? STATIC_ROUTES[url.pathname] : null;
  const asset = name === null ? null : await assets.get(name);
  if (asset === null) return error(404, "NOT_FOUND", "no such route");
  return respond(200, asset.body, {
    "content-type": asset.contentType,
    "cache-control": "no-cache",
  });
}

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return respond(status, JSON.stringify(body), {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...extra,
  });
}

function error(
  status: number,
  code: ErrorCode,
  message: string,
  extra: Record<string, string> = {},
): Response {
  const dto: ErrorDto = { code, message };
  return json(status, dto, extra);
}

function respond(status: number, body: BodyInit, headers: Record<string, string>): Response {
  return new Response(body, { status, headers: { ...SECURITY_HEADERS, ...headers } });
}
