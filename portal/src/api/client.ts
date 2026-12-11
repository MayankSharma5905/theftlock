const BASE = "/api";
const ACCESS_KEY = "theftlock.accessToken";
const REFRESH_KEY = "theftlock.refreshToken";

export interface FieldError {
  path: string;
  message: string;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details: FieldError[] = [],
  ) {
    super(message);
  }

  /** Server validation errors keyed by field name, e.g. { imei: "IMEI must be…" }. */
  fieldErrors(): Record<string, string> {
    return Object.fromEntries(this.details.map((d) => [d.path, d.message]));
  }
}

export const TOKEN_STORAGE_KEYS = { access: ACCESS_KEY, refresh: REFRESH_KEY } as const;

export const tokenStore = {
  get access() {
    return localStorage.getItem(ACCESS_KEY);
  },
  get refresh() {
    return localStorage.getItem(REFRESH_KEY);
  },
  set(tokens: { accessToken: string; refreshToken: string }) {
    localStorage.setItem(ACCESS_KEY, tokens.accessToken);
    localStorage.setItem(REFRESH_KEY, tokens.refreshToken);
  },
  clear() {
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
  },
};

let sessionExpiredHandler: () => void = () => {};
/** Called when the refresh token is rejected, so the app can return to the login page. */
export function onSessionExpired(handler: () => void) {
  sessionExpiredHandler = handler;
}

// One refresh at a time: if several requests get 401 together, they all wait for the same refresh.
let refreshing: Promise<boolean> | null = null;

function refreshTokens(): Promise<boolean> {
  refreshing ??= (async () => {
    const refreshToken = tokenStore.refresh;
    if (!refreshToken) return false;
    try {
      const res = await fetch(`${BASE}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });
      if (res.ok) {
        tokenStore.set(await res.json());
        return true;
      }
      // Another tab may have refreshed with the same token a moment earlier
      // (the server rotates it). If so, its new tokens are already stored.
      return tokenStore.refresh != null && tokenStore.refresh !== refreshToken;
    } catch {
      return false;
    }
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

const NO_REFRESH = new Set(["/auth/login", "/auth/register", "/auth/refresh", "/auth/logout"]);

async function request<T>(method: string, path: string, body?: unknown, canRetry = true): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const access = tokenStore.access;
  if (access) headers.Authorization = `Bearer ${access}`;

  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "NETWORK", "Can't reach the server. Check that it is running.");
  }

  if (res.status === 401 && canRetry && !NO_REFRESH.has(path) && tokenStore.refresh) {
    // Tokens changed while this request was in flight (another request or tab refreshed): just retry.
    if (tokenStore.access && tokenStore.access !== access) return request<T>(method, path, body, false);
    if (await refreshTokens()) return request<T>(method, path, body, false);
    tokenStore.clear();
    sessionExpiredHandler();
  }

  if (res.status === 204) return undefined as T;

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = data?.error;
    if (!err && res.status >= 500) {
      // The Vite dev proxy answers with a bare 5xx when the API server is down.
      throw new ApiError(res.status, "SERVER_UNAVAILABLE", "The server is not responding. Check that it is running.");
    }
    throw new ApiError(res.status, err?.code ?? `HTTP_${res.status}`, err?.message ?? `Request failed (${res.status})`, err?.details);
  }
  return data as T;
}

export const http = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body?: unknown) => request<T>("POST", path, body ?? {}),
};
