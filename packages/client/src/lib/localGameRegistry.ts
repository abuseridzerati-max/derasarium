export function gameRegistryWarning(clientIds: string[], serverIds: unknown): string | null {
  if (!Array.isArray(serverIds) || !serverIds.every(id => typeof id === 'string')) {
    return 'The local API did not report its games. Restart the API and refresh this page.'
  }
  const missing = clientIds.filter(id => !serverIds.includes(id))
  const extra = serverIds.filter(id => !clientIds.includes(id))
  if (!missing.length && !extra.length && serverIds.length === clientIds.length) return null
  return [
    'Local game lists differ. Restart the API and refresh this page.',
    missing.length ? 'Missing on server: ' + missing.join(', ') : '',
    extra.length ? 'Only on server: ' + extra.join(', ') : '',
  ].filter(Boolean).join(' ')
}
