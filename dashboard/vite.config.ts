import { readFileSync } from 'node:fs';
import { ServerResponse } from 'node:http';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type ProxyOptions } from 'vite';

/**
 * Backend wiring. Every browser request goes to a same-origin path under
 * /rivet, and this file maps those paths to the real servers, so the
 * RivetKV HTTP API (which sends no CORS headers) is never called cross-origin.
 *
 *   /rivet/node/{id}/...  ->  RIVETKV_NODES entry for that voter id
 *   /rivet/lab/...        ->  RIVETKV_LAB_URL (proposed lab controller)
 */
const DEFAULT_NODES = '1=http://127.0.0.1:8081,2=http://127.0.0.1:8082,3=http://127.0.0.1:8083';
const DEFAULT_LAB_URL = 'http://127.0.0.1:8090';

interface NodeTarget {
  id: number;
  target: string;
}

function parseNodes(spec: string): NodeTarget[] {
  const nodes = spec
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const match = /^(\d+)=(https?:\/\/[^\s,]+)$/.exec(entry);
      if (!match) {
        throw new Error(`RIVETKV_NODES: invalid entry "${entry}". Expected id=http://host:port`);
      }
      return { id: Number(match[1]), target: match[2] as string };
    });
  if (nodes.length === 0) throw new Error('RIVETKV_NODES lists no nodes');
  if (new Set(nodes.map((n) => n.id)).size !== nodes.length) {
    throw new Error('RIVETKV_NODES contains a duplicate node id');
  }
  return nodes.sort((a, b) => a.id - b.id);
}

/**
 * Connection failures become a 502 with a marker header. The dashboard uses it
 * to tell "the proxy could not reach the node" from a real 503 returned by
 * RivetKV itself when storage or replication is unavailable.
 */
function proxyTo(target: string, prefix: RegExp): ProxyOptions {
  return {
    target,
    changeOrigin: false,
    rewrite: (path) => path.replace(prefix, '') || '/',
    configure: (proxy) => {
      proxy.on('error', (error, _request, response) => {
        if (response instanceof ServerResponse && !response.headersSent) {
          const code = (error as NodeJS.ErrnoException).code ?? 'ERROR';
          response.writeHead(502, {
            'content-type': 'text/plain',
            'x-rivet-proxy-error': code,
          });
        }
        response.end();
      });
    },
  };
}

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), 'RIVETKV_');
  const live = command === 'serve' && mode === 'live';
  const nodes = parseNodes(!live ? DEFAULT_NODES : (env.RIVETKV_NODES ?? DEFAULT_NODES));
  const labUrl = env.RIVETKV_LAB_URL ?? DEFAULT_LAB_URL;

  const proxy: Record<string, ProxyOptions> = {
    '^/rivet/lab/': proxyTo(labUrl, /^\/rivet\/lab/),
  };
  for (const node of nodes) {
    proxy[`^/rivet/node/${node.id}/`] = proxyTo(node.target, /^\/rivet\/node\/\d+/);
  }

  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'public-replay-assets',
        apply: 'build',
        generateBundle() {
          for (const fileName of ['favicon.svg', 'replay.json']) {
            this.emitFile({ type: 'asset', fileName, source: readFileSync('public/' + fileName) });
          }
        },
      },
    ],
    define: {
      __RIVET_NODES__: JSON.stringify(
        nodes.map((n) => ({
          id: n.id,
          name: `node${n.id}`,
          basePath: `/rivet/node/${n.id}`,
        })),
      ),
    },
    server: { host: '127.0.0.1', port: 5173, proxy: live ? proxy : {} },
    preview: { host: '127.0.0.1', port: 4173, proxy: {} },
    build: { copyPublicDir: false, sourcemap: false, chunkSizeWarningLimit: 700 },
  };
});
