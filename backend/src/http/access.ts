/** Access checks of BR-14 (VR-07 to VR-09), in the order REQ-032 requires: Host, Origin, token. */
import { tokensEqual } from "./token.ts";

export interface AccessRequest {
  host: string | null;
  origin: string | null;
  authorization: string | null;
}

export type AccessDecision =
  | { ok: true }
  | { ok: false; status: 401 | 403; code: "UNAUTHORIZED" | "FORBIDDEN_HOST" | "FORBIDDEN_ORIGIN" };

export function checkAccess(
  req: AccessRequest,
  ctx: { port: number; token: string },
  needsToken: boolean,
): AccessDecision {
  const own = [`127.0.0.1:${ctx.port}`, `localhost:${ctx.port}`];
  if (req.host === null || !own.includes(req.host.toLowerCase())) {
    return { ok: false, status: 403, code: "FORBIDDEN_HOST" };
  }
  if (req.origin !== null && !own.some((h) => req.origin!.toLowerCase() === `http://${h}`)) {
    return { ok: false, status: 403, code: "FORBIDDEN_ORIGIN" };
  }
  if (needsToken && !hasToken(req.authorization, ctx.token)) {
    return { ok: false, status: 401, code: "UNAUTHORIZED" };
  }
  return { ok: true };
}

function hasToken(authorization: string | null, token: string): boolean {
  const match = /^Bearer ([A-Za-z0-9_-]+)$/i.exec(authorization ?? "");
  return match !== null && tokensEqual(token, match[1]);
}
