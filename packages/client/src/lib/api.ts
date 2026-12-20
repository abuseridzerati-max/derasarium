function resolveApiUrl(): string {
  const envUrl = import.meta.env.VITE_API_URL
  if (typeof envUrl === 'string' && envUrl.trim().length > 0) {
    return envUrl.trim()
  }

  if (typeof window !== 'undefined' && window.location) {
    const hostname = window.location.hostname
    if (hostname === 'staging.derasarium.com') {
      return 'https://api-staging.derasarium.com'
    }
    return `${window.location.protocol}//${hostname}:4000`
  }

  return 'http://localhost:4000'
}

export const API_URL = resolveApiUrl()

export class ApiError extends Error {
  status: number
  data?: Record<string, unknown>

  constructor(message: string, status: number, data?: Record<string, unknown>) {
    super(message)
    this.status = status
    this.data = data
  }
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers)
  // GET requests do not need a JSON Content-Type. Keeping it off simple
  // cross-origin reads avoids an otherwise unnecessary CORS preflight.
  if (options.body !== undefined && options.body !== null && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    credentials: 'include',
    headers,
  })

  if (!res.ok) {
    const body = (await res.json().catch(() => ({ error: res.statusText }))) as Record<string, unknown>
    throw new ApiError(typeof body.error === 'string' ? body.error : 'Request failed', res.status, body)
  }

  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}
