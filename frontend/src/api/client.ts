const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api';

const TOKEN_KEY = 'ce_erp_access_token';
const USER_KEY = 'ce_erp_user';
// Present only when the user ticked "Keep me signed in on this device".
const REFRESH_KEY = 'ce_erp_refresh_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredAuth(token: string, user: unknown, refresh?: string | null) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
  if (refresh !== undefined) {
    if (refresh) localStorage.setItem(REFRESH_KEY, refresh);
    else localStorage.removeItem(REFRESH_KEY);
  }
}

export function clearStoredAuth() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  localStorage.removeItem(REFRESH_KEY);
}

// Several requests can expire at the same moment; share one renewal between them.
let refreshInFlight: Promise<boolean> | null = null;

function renewAccessToken(): Promise<boolean> {
  const refresh = localStorage.getItem(REFRESH_KEY);
  if (!refresh) return Promise.resolve(false);
  if (!refreshInFlight) {
    refreshInFlight = fetch(`${API_BASE}/auth/refresh/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh }),
    })
      .then(async (res) => {
        if (!res.ok) return false;
        const data = (await res.json()) as { access?: string; refresh?: string };
        if (!data.access) return false;
        localStorage.setItem(TOKEN_KEY, data.access);
        if (data.refresh) localStorage.setItem(REFRESH_KEY, data.refresh);
        return true;
      })
      .catch(() => false)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

export function getStoredUser() {
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function newIdempotencyKey(prefix = 'op'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export class ApiError extends Error {
  status: number;
  data: unknown;

  constructor(message: string, status: number, data: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

function extractErrorMessage(data: unknown): string {
  if (!data) return 'Request failed.';
  if (typeof data === 'string') return data;
  if (typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    if (typeof obj.detail === 'string') return obj.detail;
    const msgs: string[] = [];
    for (const [key, val] of Object.entries(obj)) {
      if (Array.isArray(val)) {
        msgs.push(`${key}: ${val.join(', ')}`);
      } else if (typeof val === 'string') {
        msgs.push(key === 'non_field_errors' ? val : `${key}: ${val}`);
      }
    }
    if (msgs.length > 0) return msgs.join(' | ');
  }
  return 'Operation rejected by server.';
}

export async function apiRequest<T = unknown>(
  path: string,
  options: RequestInit & { idempotencyKey?: string } = {},
  isRetry = false
): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers || {});
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (options.idempotencyKey) {
    headers.set('X-Idempotency-Key', options.idempotencyKey);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  const isAuthCall = path.includes('/auth/login/');
  if (res.status === 401 && !isAuthCall && !isRetry && (await renewAccessToken())) {
    return apiRequest<T>(path, options, true);
  }

  if (res.status === 204) {
    return {} as T;
  }

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    if (res.status === 401 && !isAuthCall) {
      clearStoredAuth();
      window.location.href = '/login';
    }
    throw new ApiError(extractErrorMessage(data), res.status, data);
  }

  return data as T;
}

/** A protected file (drawing, photo): fetched with the login, because it has no public link. */
export async function fetchFile(path: string, isRetry = false): Promise<Blob> {
  const token = getStoredToken();
  const res = await fetch(`${API_BASE}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (res.status === 401 && !isRetry && (await renewAccessToken())) return fetchFile(path, true);
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(extractErrorMessage(data), res.status, data);
  }
  return res.blob();
}

export const api = {
  get: <T = unknown>(path: string) => apiRequest<T>(path, { method: 'GET' }),
  post: <T = unknown>(path: string, body?: unknown, idempotencyKey?: string) =>
    apiRequest<T>(path, {
      method: 'POST',
      body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
      idempotencyKey,
    }),
  patch: <T = unknown>(path: string, body?: unknown) =>
    apiRequest<T>(path, {
      method: 'PATCH',
      body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
    }),
  put: <T = unknown>(path: string, body: unknown) => apiRequest<T>(path, { method: 'PUT', body: JSON.stringify(body) }),
  delete: <T = unknown>(path: string) => apiRequest<T>(path, { method: 'DELETE' }),
};
