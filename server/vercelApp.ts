import express from 'express';
import { createApiRouter } from './apiApp';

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
