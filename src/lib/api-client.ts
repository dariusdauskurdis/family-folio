export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  errors: string[];
  code?: string;
}

export async function api<T = unknown>(url: string, init: { method?: string; body?: unknown } = {}): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      method: init.method ?? "GET",
      headers: init.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, status: res.status, data: null, errors: json?.errors ?? [`Request failed (${res.status})`], code: json?.code };
    return { ok: true, status: res.status, data: json as T, errors: [] };
  } catch (e) {
    return { ok: false, status: 0, data: null, errors: [`Network error: ${(e as Error).message}`] };
  }
}
