/**
 * Tiny HTTP API the public website reads from.
 *
 * Endpoints
 *   GET /api/stats        →  current live numbers (counter values, countdown)
 *   GET /api/cycles       →  last N cycle records
 *   GET /api/config       →  the 12 enabled holdings + their weights
 *   GET /healthz          →  ok / liveness
 *
 * Uses Node's built-in http module so there's no extra dependency.
 */

import http from 'node:http';
import { state, snapshot } from './state.js';
import { normaliseWeights, ENV } from './config.js';
import { log } from './logger.js';

const ALLOWED_ORIGIN = process.env.PUBLIC_ORIGIN ?? '*';

export function startApi(port: number): http.Server {
  const server = http.createServer((req, res) => {
    res.setHeader('access-control-allow-origin',  ALLOWED_ORIGIN);
    res.setHeader('access-control-allow-methods', 'GET');
    res.setHeader('access-control-allow-headers', 'content-type');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('content-type',  'application/json');

    const url = req.url ?? '/';
    try {
      if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }

      if (url === '/healthz') {
        return res.end(JSON.stringify({ ok: true, uptime: process.uptime() }));
      }
      if (url === '/api/stats') {
        return res.end(JSON.stringify(snapshot()));
      }
      if (url === '/api/cycles') {
        return res.end(JSON.stringify({ cycles: state.history.slice().reverse() }));
      }
      if (url === '/api/config') {
        return res.end(JSON.stringify({
          mint:     ENV.trumpfolioMint || null,
          holdings: normaliseWeights(),
        }));
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'not found' }));
    } catch (e) {
      log.error({ err: e, url }, 'api · handler threw');
      res.statusCode = 500;
      res.end(JSON.stringify({ error: 'internal' }));
    }
  });

  server.listen(port, () => log.info({ port }, 'api · listening'));
  return server;
}
