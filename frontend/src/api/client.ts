export const API_BASE =
  typeof window !== 'undefined' &&
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
    ? 'http://127.0.0.1:8765'
    : '';

const TOKEN_STORAGE_KEY = 'al_workbench_token';

let onUnauthorizedCallback: (() => void) | null = null;

export function setUnauthorizedHandler(cb: (() => void) | null) {
  onUnauthorizedCallback = cb;
}

export function getStoredToken(): string {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredToken(token: string) {
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function buildAuthHeaders(extra?: HeadersInit): Record<string, string> {
  const token = getStoredToken();
  const base: Record<string, string> = {};
  if (token) {
    base.Authorization = `Bearer ${token}`;
  }
  if (extra) {
    if (extra instanceof Headers) {
      extra.forEach((v, k) => {
        base[k] = v;
      });
    } else if (Array.isArray(extra)) {
      for (const [k, v] of extra) base[k] = v;
    } else {
      Object.assign(base, extra);
    }
  }
  return base;
}

function parseErrorMessage(raw: string, status: number): string {
  if (!raw) return `请求失败 (HTTP ${status})`;
  try {
    const parsed = JSON.parse(raw) as { detail?: string; message?: string };
    if (parsed.detail) return parsed.detail;
    if (parsed.message) return parsed.message;
  } catch {
    // plain text fallback
  }
  return raw;
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const isFormData = init?.body instanceof FormData;
  const headers = buildAuthHeaders(init?.headers);
  if (!isFormData && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers,
  });

  if (res.status === 401 && !path.startsWith('/api/auth/')) {
    onUnauthorizedCallback?.();
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(parseErrorMessage(text, res.status));
  }
  return res.json() as Promise<T>;
}

export async function streamSSE(
  path: string,
  body: unknown,
  onEvent: (event: Record<string, unknown>) => void,
  signal?: AbortSignal,
): Promise<void> {
  const headers = buildAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(body),
    signal,
  });

  if (res.status === 401) {
    onUnauthorizedCallback?.();
  }

  if (!res.ok || !res.body) {
    const text = await res.text();
    throw new Error(parseErrorMessage(text, res.status));
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const raw of lines) {
      const line = raw.trim();
      if (!line.startsWith('data:')) continue;
      const jsonStr = line.slice(5).trim();
      if (!jsonStr) continue;
      try {
        onEvent(JSON.parse(jsonStr));
      } catch {
        // ignore partial line
      }
    }
  }
}

export async function downloadWithAuth(path: string, fallbackName: string): Promise<void> {
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    headers: buildAuthHeaders(),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(parseErrorMessage(text, res.status));
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackName;
  a.click();
  URL.revokeObjectURL(url);
}
