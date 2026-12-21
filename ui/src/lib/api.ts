import type { AuthResponse } from "@/types/chat";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterMs: number | undefined;

  constructor(
    message: string,
    status: number,
    code = "REQUEST_FAILED",
    retryAfterMs?: number
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

export function normalizeServerUrl(raw?: string | null): string {
  const trimmed = (raw ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) {
    return "http://localhost";
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return `http://${trimmed}`;
}

export function isSameOriginApi(): boolean {
  return (process.env.NEXT_PUBLIC_API_URL ?? "").trim().toLowerCase() === "same-origin";
}

function getDefaultApiUrl(): string {
  if (isSameOriginApi()) {
    return "";
  }
  return normalizeServerUrl(process.env.NEXT_PUBLIC_SOCKET_URL || "http://localhost");
}

// Access tokens stay strictly in JS memory — never persisted in localStorage/sessionStorage.
let memoryAccessToken: string | null = null;
let apiBaseUrl: string | null = null;
let refreshInFlight: Promise<AuthResponse | null> | null = null;
const tokenListeners = new Set<(token: string | null) => void>();

export function getApiBaseUrl(): string {
  return apiBaseUrl ?? getDefaultApiUrl();
}

export function setApiBaseUrl(url: string): void {
  if (isSameOriginApi()) {
    apiBaseUrl = "";
    return;
  }
  apiBaseUrl = normalizeServerUrl(url);
}

export function getAccessToken(): string | null {
  return memoryAccessToken;
}

export function setAccessToken(token: string | null): void {
  memoryAccessToken = token;
  for (const listener of tokenListeners) {
    listener(token);
  }
}

export function onAccessTokenChange(
  listener: (token: string | null) => void
): () => void {
  tokenListeners.add(listener);
  return () => {
    tokenListeners.delete(listener);
  };
}

async function parseError(res: Response): Promise<ApiError> {
  const retryHeader = res.headers.get("retry-after");
  const headerRetryMs =
    retryHeader && Number.isFinite(Number(retryHeader))
      ? Math.max(1000, Number(retryHeader) * 1000)
      : undefined;

  try {
    const data = (await res.json()) as {
      error?: string;
      code?: string;
      retryAfterMs?: number;
    };
    return new ApiError(
      data.error || `Request failed (${res.status}).`,
      res.status,
      data.code || "REQUEST_FAILED",
      typeof data.retryAfterMs === "number" ? data.retryAfterMs : headerRetryMs
    );
  } catch {
    return new ApiError(
      `Request failed (${res.status}).`,
      res.status,
      "REQUEST_FAILED",
      headerRetryMs
    );
  }
}

/** Single-flight refresh using the httpOnly refresh cookie. */
export async function refreshAccessToken(): Promise<AuthResponse | null> {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  refreshInFlight = (async () => {
    try {
      const res = await fetch(`${getApiBaseUrl()}/auth/refresh`, {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) {
        setAccessToken(null);
        return null;
      }
      const data = (await res.json()) as AuthResponse;
      setAccessToken(data.accessToken);
      return data;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

interface FetchOptions extends RequestInit {
  skipAuth?: boolean;
  skipRefreshRetry?: boolean;
  baseUrlOverride?: string;
}

export async function apiFetchRaw(
  path: string,
  options: FetchOptions = {}
): Promise<Response> {
  const {
    skipAuth = false,
    skipRefreshRetry = false,
    baseUrlOverride,
    headers: rawHeaders,
    ...rest
  } = options;
  const targetBase = baseUrlOverride
    ? normalizeServerUrl(baseUrlOverride)
    : getApiBaseUrl();

  const headers = new Headers(rawHeaders);
  if (
    rest.body !== undefined &&
    !(rest.body instanceof FormData) &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json");
  }
  if (!skipAuth && memoryAccessToken) {
    headers.set("Authorization", `Bearer ${memoryAccessToken}`);
  }

  const res = await fetch(`${targetBase}${path}`, {
    ...rest,
    headers,
    credentials: "include",
  });

  if (
    res.status === 401 &&
    !skipAuth &&
    !skipRefreshRetry &&
    !path.startsWith("/auth/")
  ) {
    const refreshed = await refreshAccessToken();
    if (refreshed?.accessToken) {
      headers.set("Authorization", `Bearer ${refreshed.accessToken}`);
      const retried = await fetch(`${targetBase}${path}`, {
        ...rest,
        headers,
        credentials: "include",
      });
      if (!retried.ok) {
        throw await parseError(retried);
      }
      return retried;
    }
  }

  if (!res.ok) {
    throw await parseError(res);
  }

  return res;
}

export async function apiFetch<T>(
  path: string,
  options: FetchOptions = {}
): Promise<T> {
  const res = await apiFetchRaw(path, options);
  return (await res.json()) as T;
}
