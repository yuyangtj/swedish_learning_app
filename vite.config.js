import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.js'],
    globals: true,
    // The MCP service's own tests need the emulators: see mcp/package.json.
    include: ['src/**/*.test.{js,jsx}', 'pipeline/**/*.test.js'],
  },
  // phonon-tts runs in a module worker that loads its WebAssembly relative to itself.
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['phonon-tts'] },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Svenska – Swedish Learning',
        short_name: 'Svenska',
        description: 'Learn Swedish with spaced repetition and AI generation',
        theme_color: '#19191f',
        background_color: '#19191f',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
          { src: '/flag.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg}']
      }
    })
  ]
})
