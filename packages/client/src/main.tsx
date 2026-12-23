import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@derasarium/theme/theme.css'
import './styles/tokens.css'
import './index.css'
import './styles/arcade.css'
import './styles/identity.css'
import './styles/player-surfaces.css'
import './game-loader/neon-snake.css'
import './game-loader/memory-heist.css'
import './i18n'
import App from './App.tsx'
import ErrorBoundary from './components/ErrorBoundary.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
