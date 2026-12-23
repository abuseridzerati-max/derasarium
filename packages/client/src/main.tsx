import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@derasarium/theme/theme.css'
import './styles/tokens.css'
import './index.css'
import './styles/arcade.css'
import './styles/identity.css'
import './styles/player-surfaces.css'
import './game-loader/neon-snake.css'
import './game-loader/prism-drop.css'
import './game-loader/memory-heist.css'
import './i18n'
import { API_URL } from './lib/api'
import { gameRegistryWarning } from './lib/localGameRegistry'
import { CLIENT_GAME_PLUGINS } from './games/registry'
import App from './App.tsx'
import ErrorBoundary from './components/ErrorBoundary.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)

if (import.meta.env.DEV && ['localhost', '127.0.0.1'].includes(window.location.hostname)) {
  // Never block practice or make a diagnostic request to a hosted API.
  const health = new URL(API_URL + '/health', window.location.origin)
  if (['localhost', '127.0.0.1'].includes(health.hostname)) {
    void fetch(health, { cache: 'no-store', credentials: 'omit' })
      .then(response => response.json())
      .then(payload => {
        const warning = gameRegistryWarning(Object.keys(CLIENT_GAME_PLUGINS), payload?.gameIds)
        if (warning) console.warn(warning)
      })
      .catch(() => console.warn('Local API unavailable. Start it and refresh to check game compatibility.'))
  }
}
