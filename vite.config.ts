/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import fs from 'node:fs'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'

// Analysis server (SPEC B1): /api/kimya is proxied with the shared key and the client IP added server-side, like api/kimya/[...path].ts.
// Key: env KIMYA_API_KEY, else the gitignored server/.env.local line KIMYA_API_KEY=... Never logged.
const kimyaTarget = (process.env.KIMYA_SERVER_URL || '').replace(/\/+$/, '')
function kimyaKey(): string | undefined {
  if (process.env.KIMYA_API_KEY) return process.env.KIMYA_API_KEY.trim() || undefined
  try {
    const m = fs.readFileSync(path.join(process.cwd(), 'server', '.env.local'), 'utf8').match(/^\s*KIMYA_API_KEY\s*=\s*(.*?)\s*$/m)
    return m?.[1]?.replace(/^["']|["']$/g, '') || undefined
  } catch { return undefined }
}
// Answers the request itself. Returning false makes Vite end the response too, which is a no-op after this.
function replyError(res: ServerResponse, status: number, detail: string): false {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify({ detail }))
  return false
}
const kimyaProxy = {
  '/api/kimya': {
    target: kimyaTarget || 'http://127.0.0.1:9', // never used: bypass answers first when KIMYA_SERVER_URL is empty
    changeOrigin: true,
    rewrite: (p: string) => p.replace(/^\/api\/kimya/, ''),
    bypass: (_req: IncomingMessage, res: ServerResponse | undefined) => {
      if (!res) return undefined // websocket upgrades: not used by the app
      if (!kimyaTarget) return replyError(res, 503, 'server not configured')
      if (!kimyaKey()) return replyError(res, 500, 'The analysis proxy is not configured (KIMYA_API_KEY is missing on the host).')
      return undefined
    },
    configure: (proxy: { on: (ev: 'proxyReq', cb: (out: { setHeader: (k: string, v: string) => void }, req: IncomingMessage) => void) => void }) => {
      proxy.on('proxyReq', (out, req) => {
        const key = kimyaKey()
        if (key) out.setHeader('X-Kimya-Key', key)
        const xff = req.headers['x-forwarded-for']
        const ip = (Array.isArray(xff) ? xff.join(',') : (xff ?? '')).split(',')[0].trim() || req.socket?.remoteAddress || ''
        if (ip) out.setHeader('X-Kimya-Client-Ip', ip)
      })
    },
  },
}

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
  server: { headers: coiHeaders, proxy: kimyaProxy },
  preview: { headers: coiHeaders, proxy: kimyaProxy },
  test: { include: ['src/**/*.test.ts'], css: { include: [/theme.css/] } },
})
