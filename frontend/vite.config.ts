import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// /api is proxied to FastAPI so the browser sees one origin (no CORS in dev).
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': `http://localhost:${process.env.API_PORT ?? 8000}` } },
})
