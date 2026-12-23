import { dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv, normalizePath } from 'vite'
import react from '@vitejs/plugin-react'
import { createCloudflareAnalyticsPlugin } from './cfAnalytics.ts'
import { getClientDeployment } from './deploymentConfig.ts'
import { createSeoPagesPlugin } from './seoPages.mjs'

const displayFont = fileURLToPath(import.meta.resolve(
  '@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2',
))

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env };
  const deployment = getClientDeployment(env);
  return {
  plugins: [react(), createCloudflareAnalyticsPlugin(env.VITE_CF_ANALYTICS_TOKEN), createSeoPagesPlugin(deployment.environment), {
    name: 'derasarium-display-font-preload',
    transformIndexHtml: {
      order: 'pre',
      handler(_html, { filename, server }) {
        const href = server
          ? `/@fs/${normalizePath(displayFont)}`
          : normalizePath(relative(dirname(filename), displayFont))
        return [{
          tag: 'link',
          attrs: { rel: 'preload', as: 'font', type: 'font/woff2', href, crossorigin: 'anonymous' },
          injectTo: 'head-prepend',
        }]
      },
    },
  }, {
    name: 'derasarium-deployment-identity',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'deployment.json', source: JSON.stringify({ ...deployment, apiOrigin: env.VITE_API_URL ?? 'local', commercialMoneyEnabled: false }) });
    },
  }],
  define: {
    'import.meta.env.VITE_BUILD_REVISION': JSON.stringify(deployment.revision),
    'import.meta.env.VITE_APP_ENV': JSON.stringify(deployment.environment),
  },
  server: {
    // Default (no host set) resolved "localhost" to IPv6-only (::1) on
    // this machine, so browsers trying IPv4 127.0.0.1 first got
    // ECONNREFUSED. Binding explicitly covers both.
    host: true,
  },
  }
})
