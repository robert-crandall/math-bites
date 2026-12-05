import createClient from "openapi-fetch";
import type { components, paths } from "./schema";

const baseUrl = typeof window !== "undefined" ? window.location.origin : "";
const AUTH_BYPASS_PATHS = new Set([
  "/api/app",
  "/api/healthz",
  "/api/auth/me",
  "/api/auth/login",
  "/api/auth/register",
  "/api/auth/logout",
]);

export type SessionAlert = null | "expired" | "account_changed";

const sessionAlertListeners = new Set<(alert: SessionAlert) => void>();
let activeUserId: string | null = null;
let sessionAlert: SessionAlert = null;
let expireGeneration = 0;
const requestGeneration = new Map<string, number>();

function setSessionAlert(next: SessionAlert) {
  sessionAlert = next;
  for (const listener of sessionAlertListeners) listener(next);
}

function jsonErrorResponse(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function syncSessionUser(userId: string | null) {
  activeUserId = userId;
}

export function onSessionAlertChange(
  listener: (alert: SessionAlert) => void,
): () => void {
  sessionAlertListeners.add(listener);
  return () => {
    sessionAlertListeners.delete(listener);
    if (sessionAlertListeners.size === 0) {
      sessionAlert = null;
      activeUserId = null;
      requestGeneration.clear();
    }
  };
}

/**
 * Shared typed API client generated from docs/openapi.json.
 * Same-origin session cookies accompany browser requests automatically.
 * `redirect: "manual"` plus response normalization converts edge-auth
 * login redirects (`opaqueredirect` / 3xx) into a non-empty error body so
 * callers checking `if (error)` never mistake an expired session for success.
 */
export const api = createClient<paths>({
  baseUrl,
  redirect: "manual",
  fetch: (request) => globalThis.fetch(request),
});

api.use({
  async onRequest({ id, request, schemaPath, options }) {
    if (sessionAlert && activeUserId && !AUTH_BYPASS_PATHS.has(schemaPath)) {
      const checkGen = expireGeneration;
      try {
        const meRes = await options.fetch(
          new Request(new URL("/api/auth/me", request.url), { redirect: "manual" }),
        );
        if (isAuthRedirect(meRes) || !meRes.ok) {
          expireGeneration += 1;
          setSessionAlert("expired");
          return jsonErrorResponse(503, "Session expired. Sign in again to continue.");
        }
        const me = (await meRes.json()) as { id?: unknown };
        if (typeof me?.id !== "string" || me.id !== activeUserId) {
          expireGeneration += 1;
          setSessionAlert("account_changed");
          return jsonErrorResponse(
            403,
            "Signed in as a different account. Sign back in as the original user to save your progress, or reload to switch accounts.",
          );
        }
        if (checkGen !== expireGeneration) {
          return jsonErrorResponse(503, "Session expired. Sign in again to continue.");
        }
        setSessionAlert(null);
      } catch {
        return jsonErrorResponse(503, "Session expired. Sign in again to continue.");
      }
    }
    requestGeneration.set(id, expireGeneration);
  },
  onResponse({ id, response, schemaPath }) {
    const startedGen = requestGeneration.get(id);
    requestGeneration.delete(id);
    if (isAuthRedirect(response)) {
      expireGeneration += 1;
      setSessionAlert("expired");
      return jsonErrorResponse(503, "Session expired. Sign in again to continue.");
    }
    if (
      response.ok &&
      startedGen === expireGeneration &&
      schemaPath !== "/api/app" &&
      schemaPath !== "/api/healthz"
    ) {
      setSessionAlert(null);
    }
    return response;
  },
  onError({ id }) {
    requestGeneration.delete(id);
  },
});

function isAuthRedirect(response: Response): boolean {
  return (
    response.type === "opaqueredirect" ||
    (response.status >= 300 && response.status < 400)
  );
}

export type User = components["schemas"]["User"];
export type AppInfo = components["schemas"]["AppInfo"];
export type ApiToken = components["schemas"]["ApiToken"];
export type CreatedApiToken = components["schemas"]["CreatedApiToken"];
export type LoginRequest = components["schemas"]["LoginRequest"];
export type RegisterRequest = components["schemas"]["RegisterRequest"];
