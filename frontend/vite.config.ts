import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Forward API calls to the NestJS backend so the browser sees one origin (no CORS setup in dev).
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
})
