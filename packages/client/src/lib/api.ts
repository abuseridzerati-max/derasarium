function resolveApiUrl(): string {
  const envUrl = import.meta.env?.VITE_API_URL
  if (typeof envUrl === 'string' && envUrl.trim().length > 0) {
    return envUrl.trim()
  }

  if (typeof window !== 'undefined' && window.location) {
    const hostname = window.location.hostname
    if (hostname === 'staging.derasarium.com' || hostname === 'admin-staging.derasarium.com') {
      return 'https://api-staging.derasarium.com'
    }
    if (hostname === 'derasarium.com' || hostname === 'admin.derasarium.com') return 'https://api.derasarium.com'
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

type AdminReauthHandler = () => Promise<boolean>
let adminReauthHandler: AdminReauthHandler | undefined
let pendingAdminReauth: Promise<boolean> | undefined

export function registerAdminReauth(handler: AdminReauthHandler): () => void {
  adminReauthHandler = handler
  return () => {
    if (adminReauthHandler === handler) adminReauthHandler = undefined
  }
}

function requestAdminReauth(): Promise<boolean> {
  if (!pendingAdminReauth && adminReauthHandler) {
    pendingAdminReauth = adminReauthHandler().finally(() => { pendingAdminReauth = undefined })
  }
  return pendingAdminReauth ?? Promise.resolve(false)
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  try {
    return await performFetch<T>(path, options)
  } catch (error) {
    if (error instanceof ApiError && error.status === 428 && error.data?.code === 'ADMIN_REAUTH_REQUIRED' &&
      (path.startsWith('/api/admin/') || path.startsWith('/api/competitions/')) &&
      !options.signal?.aborted && await requestAdminReauth()) {
      return performFetch<T>(path, options)
    }
    throw error
  }
}

async function performFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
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
    if (path.startsWith('/api/admin/') && path !== '/api/admin/me' && path !== '/api/admin/login' &&
      !path.startsWith('/api/admin/access/') && res.status === 401 && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('admin-session-expired'))
    }
    const body = (await res.json().catch(() => ({ error: res.statusText }))) as Record<string, unknown>
    if (body.code === 'ADMIN_SESSION_INVALID' && path !== '/api/admin/me' && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('admin-session-expired'))
    }
    throw new ApiError(typeof body.error === 'string' ? body.error : 'Request failed', res.status, body)
  }

  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}
