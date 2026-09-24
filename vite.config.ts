import { defineConfig, type Plugin, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Start.bat waits on this file, then opens whatever URL Vite actually bound. */
const DEV_URL_FILE = path.join(os.tmpdir(), 'reverie-ui-url.txt');
/** Written by server/index.ts when it binds (6969, or the next free port). */
const API_URL_FILE = path.join(os.tmpdir(), 'reverie-api-url.txt');
const API_ORIGIN_FALLBACK = 'http://127.0.0.1:6969';

function readApiOrigin(): string {
  try {
    const raw = fs.readFileSync(API_URL_FILE, 'utf8').trim();
    if (/^http:\/\/127\.0\.0\.1:\d+$/.test(raw)) return raw;
  } catch {
    /* first request before the API has bound */
  }
  return API_ORIGIN_FALLBACK;
}

function writeDevUrlPlugin(): Plugin {
  return {
    name: 'reverie-write-dev-url',
    configureServer(server: ViteDevServer) {
      const write = () => {
        const addr = server.httpServer?.address();
        if (!addr || typeof addr === 'string') return;
        fs.writeFileSync(DEV_URL_FILE, `http://127.0.0.1:${addr.port}`, 'utf8');
      };
      if (server.httpServer?.listening) write();
      else server.httpServer?.once('listening', write);
    },
  };
}

/** Proxy /api to whichever port Express actually bound. */
function apiProxyPlugin(): Plugin {
  return {
    name: 'reverie-api-proxy',
    configureServer(vite: ViteDevServer) {
      vite.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith('/api')) return next();
        // Isolated UI review: render layoutqa without contacting local user data.
        if (process.env.REVERIE_NO_API === '1') {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'API disabled for isolated UI review.', code: 'qa_no_api' }));
          return;
        }
        const dest = new URL(req.url, readApiOrigin());
        const headers = { ...req.headers, host: dest.host };
        delete headers.connection;
        const up = http.request(
          {
            hostname: dest.hostname,
            port: dest.port,
            path: dest.pathname + dest.search,
            method: req.method,
            headers,
          },
          (incoming) => {
            res.writeHead(incoming.statusCode ?? 502, incoming.headers);
            incoming.pipe(res);
          },
        );
        up.on('error', (err) => {
          if (res.headersSent) return res.end();
          console.error('[vite proxy /api]', err.message);
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error:
              'Reverie API server is not running. Use Start.bat or `npm run dev` so both UI and server start, then refresh.',
            code: 'backend_down',
          }));
        });
        req.pipe(up);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), writeDevUrlPlugin(), apiProxyPlugin()],
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('./shared', import.meta.url)),
    },
  },
  // Local Whisper (transformers.js) — avoid pre-bundling WASM/ONNX workers
  optimizeDeps: {
    exclude: ['@huggingface/transformers'],
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    // If 5173 is taken, use 5174, 5175, … Start.bat opens the bound URL.
    // /api is proxied by apiProxyPlugin to whatever port Express bound.
  },
  worker: {
    format: 'es',
  },
});
