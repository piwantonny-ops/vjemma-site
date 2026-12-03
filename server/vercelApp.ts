import express from 'express';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApiRouter } from './apiApp.js';

export function createVercelApp(defaultPath?: string): express.Express {
  const app = express();
  app.set('trust proxy', 1);

  app.use((req, _res, next) => {
    const rawUrl = req.url || '/';
    const qIndex = rawUrl.indexOf('?');
    const rawPath = qIndex >= 0 ? rawUrl.slice(0, qIndex) : rawUrl;
    const rawSearch = qIndex >= 0 ? rawUrl.slice(qIndex) : '';
    const params = new URLSearchParams(rawSearch.startsWith('?') ? rawSearch.slice(1) : rawSearch);
    const rewritePath = params.get('__path');

    if (rewritePath) {
      params.delete('__path');
      const cleanRewrite = rewritePath.startsWith('/') ? rewritePath : `/${rewritePath}`;
      const nextQs = params.toString();
      req.url = `/api${cleanRewrite}${nextQs ? `?${nextQs}` : ''}`;
    } else if (
      defaultPath &&
      (rawPath === '/' || rawPath === '' || rawPath === '/api' || rawPath === '/api/index')
    ) {
      req.url = `${defaultPath}${rawSearch}`;
    }
    next();
  });

  const apiRouter = createApiRouter();
  app.use('/api', apiRouter);
  app.use('/', apiRouter);

  return app;
}

export function createVercelHandler(defaultPath?: string) {
  let cachedApp: express.Express | null = null;

  return function vercelHandler(req: IncomingMessage, res: ServerResponse) {
    try {
      if (!cachedApp) {
        cachedApp = createVercelApp(defaultPath);
      }
      return cachedApp(req as unknown as express.Request, res as unknown as express.Response);
    } catch (err) {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(
          JSON.stringify({
            ok: false,
            error: err instanceof Error ? err.message : 'Serverless handler error.',
          })
        );
      }
    }
  };
}
