import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // The app's window, and the page it serves to a phone.
  build: { rolldownOptions: { input: ['index.html', 'phone.html'] } },
})
