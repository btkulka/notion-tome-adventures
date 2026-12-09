/**
 * Serves the scene dresser on Ben's PC from Tome's dev server, so its Haiku runs on his Claude Code
 * subscription (src/features/maps/dress/local.ts). Dev only: a deployed Tome has no Claude Code to
 * run, and falls back to the Worker (worker/api/dress.ts) and then to rules.
 *
 *   POST /local-dress           a map in, newline-delimited JSON out: progress per scene, then the dressing
 *   POST /local-dress/mcp/:run  the MCP endpoint a scene's `claude -p` run calls its tools through
 *   GET  /local-dress/health    whether it's here at all
 *
 * Only loopback requests are served: these spend Ben's subscription.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin, ViteDevServer } from 'vite';

const readBody = (req: IncomingMessage) =>
  new Promise<string>((resolve, reject) => {
    let s = '';
    req.on('data', (d) => (s += d));
    req.on('end', () => resolve(s));
    req.on('error', reject);
  });

/** What src/features/maps/dress/local.ts exports (typed here so the Node config doesn't pull in app code). */
interface LocalDress {
  handleMcp(runId: string, body: unknown): { status: number; json?: unknown };
  dressLocally(req: unknown, origin: string, onProgress: (n: number, total: number, scene: { name: string } | undefined) => void): Promise<unknown>;
}

const loopback = (req: IncomingMessage) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');

export function localDress(): Plugin {
  return {
    name: 'tome-local-dress',
    apply: 'serve',
    configureServer(server: ViteDevServer) {
      const load = () => server.ssrLoadModule('/src/features/maps/dress/local.ts') as Promise<LocalDress>;
      server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
        const url = req.url ?? '';
        if (!url.startsWith('/local-dress')) return next();
        if (!loopback(req)) {
          res.statusCode = 403;
          return res.end('Only from this computer');
        }
        try {
          if (url === '/local-dress/health') {
            res.setHeader('content-type', 'application/json');
            return res.end(JSON.stringify({ ok: true }));
          }
          const mcp = url.match(/^\/local-dress\/mcp\/([\w-]+)/);
          if (mcp) {
            if (req.method !== 'POST') {
              res.statusCode = req.method === 'DELETE' ? 200 : 405;
              return res.end();
            }
            const { handleMcp } = await load();
            const out = handleMcp(mcp[1], JSON.parse(await readBody(req)));
            res.statusCode = out.status;
            if (out.json === undefined) return res.end();
            res.setHeader('content-type', 'application/json');
            return res.end(JSON.stringify(out.json));
          }
          if (url === '/local-dress' && req.method === 'POST') {
            const { dressLocally } = await load();
            const body = JSON.parse(await readBody(req));
            res.setHeader('content-type', 'application/x-ndjson');
            const line = (o: unknown) => res.write(`${JSON.stringify(o)}\n`);
            const origin = `http://127.0.0.1:${server.config.server.port ?? 1974}`;
            try {
              const dressing = await dressLocally(body, origin, (n, total, scene) => line({ type: 'progress', n, total, scene: scene?.name }));
              line({ type: 'done', dressing });
            } catch (e) {
              line({ type: 'error', message: e instanceof Error ? e.message : String(e) });
            }
            return res.end();
          }
          next();
        } catch (e) {
          res.statusCode = 500;
          res.end(e instanceof Error ? e.message : String(e));
        }
      });
    },
  };
}
