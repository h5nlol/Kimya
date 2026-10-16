/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const coiHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
}

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'kimya-dock-dev-route',
      transformIndexHtml(html, ctx) {
        const url = ctx.originalUrl ?? ''
        if (url.startsWith('/dock-dev') || url.includes('dock-dev=1')) {
          return html.replace('/src/main.tsx', '/src/dock/dev.tsx')
        }
        return html
      },
    },
  ],
  server: { headers: coiHeaders },
  preview: { headers: coiHeaders },
  test: { include: ['src/**/*.test.ts'], css: { include: [/theme.css/] } },
})
