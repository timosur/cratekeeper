import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../styles/theme.css'
import '../styles/base.css'
import '../styles/shared.css'
import { installBackend } from '../shared/backend.ts'
import { createPhoneBackend } from './backend.ts'
import PhoneApp from './PhoneApp.tsx'

const phone = createPhoneBackend((url, init) => fetch(url, init))
installBackend(phone.backend)

// Light or dark as the phone has it.
const dark = window.matchMedia('(prefers-color-scheme: dark)')
const follow = () => {
  document.documentElement.dataset.theme = dark.matches ? 'dark' : 'light'
}
follow()
dark.addEventListener('change', follow)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PhoneApp phone={phone} />
  </StrictMode>,
)
