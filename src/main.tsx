import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/theme.css'
import './styles/base.css'
import './styles/shared.css'
import App from './App.tsx'
import { installBackend } from './shared/backend.ts'
import { tauriBackend } from './shared/tauriBackend.ts'

installBackend(tauriBackend)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
