// Only carry record selectors across the host boundary. Other query strings may contain secrets.
export function staffRedirect(location: Pick<Location, 'hostname' | 'pathname' | 'search'>): string | null {
  const { hostname, pathname, search } = location
  if (!/^\/admin(?:\/|$)/i.test(pathname)) return null
  const domain = hostname === 'staging.derasarium.com'
    ? 'admin-staging.derasarium.com'
    : ['derasarium.com', 'www.derasarium.com'].includes(hostname) ? 'admin.derasarium.com' : null
  if (!domain) return null
  const target = new URL('https://' + domain)
  target.pathname = pathname
  const params = new URLSearchParams(search)
  for (const key of ['id', 'game']) {
    const value = params.get(key)
    if (value && value.length <= 128 && !/[\x00-\x1f/\\?#]/.test(value) && value !== '.' && value !== '..') {
      target.searchParams.set(key, value)
    }
  }
  return target.href
}
