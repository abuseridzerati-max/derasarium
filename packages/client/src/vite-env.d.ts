/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_BUILD_REVISION: string
  readonly VITE_APP_ENV: string
  readonly VITE_TURNSTILE_SITE_KEY?: string
  readonly VITE_CF_ANALYTICS_TOKEN?: string
}
