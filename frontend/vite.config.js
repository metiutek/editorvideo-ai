import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// In sviluppo (`npm run dev`) le chiamate vanno al backend su 8760;
// in produzione il backend serve direttamente la cartella dist.
// VEDIT_API lo sposta: per provare la UI senza toccare l'editor aperto.
const api = process.env.VEDIT_API || 'http://127.0.0.1:8760'

export default defineConfig({
  plugins: [react()],
  base: './',
  server: {
    port: 5173,
    proxy: {
      '/api': api,
      '/ws': { target: api.replace(/^http/, 'ws'), ws: true },
    },
  },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 900 },
})
