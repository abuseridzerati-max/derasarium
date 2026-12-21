import type { Plugin } from 'vite'

const CF_ANALYTICS_TOKEN_PATTERN = /^[a-f0-9]{16,64}$/i
const CF_ANALYTICS_BEACON_SRC = 'https://static.cloudflareinsights.com/beacon.min.js'

export function normalizeCloudflareAnalyticsToken(raw: string | undefined): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!CF_ANALYTICS_TOKEN_PATTERN.test(trimmed)) return null
  return trimmed
}

export function injectCloudflareAnalyticsHtml(
  html: string,
  rawToken: string | undefined,
): string {
  const token = normalizeCloudflareAnalyticsToken(rawToken)
  if (!token) return html
  if (html.includes(CF_ANALYTICS_BEACON_SRC)) return html

  const snippet = `<script defer src="${CF_ANALYTICS_BEACON_SRC}" data-cf-beacon='{"token":"${token}"}'></script>`
  if (html.includes('</body>')) {
    return html.replace('</body>', `${snippet}</body>`)
  }
  return `${html}${snippet}`
}

export function createCloudflareAnalyticsPlugin(rawToken: string | undefined): Plugin {
  return {
    name: 'derasarium-cf-analytics',
    transformIndexHtml(html) {
      return injectCloudflareAnalyticsHtml(html, rawToken)
    },
  }
}
