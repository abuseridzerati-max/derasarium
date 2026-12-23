import {
  getRouteMetaTags,
  PUBLIC_SEO_PATHS,
  resolvePublicSeoMetadata,
  SPA_FALLBACK_METADATA,
} from './src/lib/seo.ts'

const seoBlock = /<!-- route-seo:start -->[\s\S]*?<!-- route-seo:end -->/
const contentBlock = /<!-- route-content:start -->[\s\S]*?<!-- route-content:end -->/

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => entities[character])
}

export function renderSeoHtml(html, metadata, isHome = false) {
  if (!seoBlock.test(html) || !contentBlock.test(html)) {
    throw new Error('The client HTML is missing its route metadata or content markers.')
  }

  const tags = getRouteMetaTags(metadata)
    .filter(([, , content]) => content !== undefined)
    .map(([attribute, value, content]) => `<meta ${attribute}="${value}" content="${escapeHtml(content)}" />`)
  const head = [
    `<title>${escapeHtml(metadata.title)}</title>`,
    ...(metadata.canonicalUrl ? [`<link rel="canonical" href="${escapeHtml(metadata.canonicalUrl)}" />`] : []),
    ...tags,
  ]
  if (isHome) {
    const structuredData = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: metadata.heading,
      url: metadata.canonicalUrl,
      inLanguage: 'en',
      description: metadata.description,
    }).replace(/</g, '\\u003c')
    head.push(`<script type="application/ld+json">${structuredData}</script>`)
  }
  const withSeo = html.replace(seoBlock, () => head.join('\n    '))
  if (isHome) return withSeo

  return withSeo.replace(contentBlock, () => [
    `<h1 style="margin:0 0 12px;font-size:32px;line-height:1.18;">${escapeHtml(metadata.heading)}</h1>`,
    `<p style="max-width:760px;line-height:1.55;color:#cbd5e1;">${escapeHtml(metadata.description)}</p>`,
  ].join('\n          '))
}

/** @returns {import('vite').Plugin} */
export function createSeoPagesPlugin(environment) {
  return {
    name: 'derasarium-seo-pages',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const index = bundle['index.html']
        if (!index || index.type !== 'asset' || typeof index.source !== 'string') {
          throw new Error('The client HTML is required to generate public route pages.')
        }

        const html = index.source
        const hostname = environment === 'production' ? 'derasarium.com' : ''
        for (const path of PUBLIC_SEO_PATHS) {
          const meta = resolvePublicSeoMetadata(path, hostname)
          const routeHtml = renderSeoHtml(html, meta, path === '/')
          if (path === '/') {
            index.source = routeHtml
          } else {
            this.emitFile({ type: 'asset', fileName: `${path.slice(1)}.html`, source: routeHtml })
          }
        }
        this.emitFile({
          type: 'asset',
          fileName: 'spa.html',
          source: renderSeoHtml(html, SPA_FALLBACK_METADATA),
        })
      },
    },
  }
}
