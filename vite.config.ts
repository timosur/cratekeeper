import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * The phone's page runs in a browser, which has no Tauri, and the Mac serves it only the files that
 * `phone.html` names: the build fails if one of them holds Tauri code or loads another later.
 */
const phoneWithoutTauri: Plugin = {
  name: 'phone-without-tauri',
  generateBundle(_, bundle) {
    const page = Object.values(bundle).find((file) => file.type === 'chunk' && file.facadeModuleId?.endsWith('/phone.html'))
    if (!page) this.error('The phone page is missing from the build.')
    const files = new Set([page.fileName])
    for (const name of files) {
      const file = bundle[name]
      if (file?.type !== 'chunk') continue
      const tauri = file.moduleIds.find((id) => id.includes('@tauri-apps'))
      if (tauri) this.error(`The phone page holds Tauri code: ${tauri}`)
      if (file.dynamicImports.length) this.error(`The phone page loads a file later, which the Mac does not serve: ${file.dynamicImports.join(', ')}`)
      file.imports.forEach((imported) => files.add(imported))
    }
  },
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), phoneWithoutTauri],
  // The app's window, and the page it serves to a phone.
  build: { rolldownOptions: { input: ['index.html', 'phone.html'] } },
})
