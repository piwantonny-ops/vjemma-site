import express from 'express';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { createApiRouter } from './server/apiApp.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  const apiRouter = createApiRouter();
  app.use('/api', apiRouter);
  app.post('/', (req, res, next) => {
    const qIdx = req.url.indexOf('?');
    const qs = qIdx >= 0 ? req.url.slice(qIdx) : '';
    req.url = `/gosentepay/callback${qs}`;
    return apiRouter(req, res, next);
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');

  if (!isProd) {
    process.env.DISABLE_HMR = 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        allowedHosts: true,
      },
      plugins: [
        {
          name: 'disable-hmr-ws-client',
          transform(code: string, id: string) {
            if (id.includes('vite/dist/client/client.mjs') || id.endsWith('/@vite/client')) {
              return code
                .replace(
                  'transport.connect(createHMRHandler(handleMessage));',
                  '/* HMR WebSocket disabled in preview */'
                )
                .replace(
                  'else throw new SendBeforeConnectError("send was called before connect");',
                  'else return;'
                )
                .replace(
                  'else throw new SendBeforeConnectError("invoke was called before connect");',
                  'else return;'
                );
            }
          },
        },
      ],
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    const setNoCacheHtmlHeaders = (res: ExpressResponse) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    };

    app.get('/version.json', (_req: ExpressRequest, res: ExpressResponse) => {
      setNoCacheHtmlHeaders(res);
      res.sendFile(path.join(distDir, 'version.json'));
    });
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          const low = filePath.toLowerCase();
          if (
            low.endsWith('index.html') ||
            low.endsWith('sw.js') ||
            low.endsWith('version.json') ||
            low.endsWith('manifest.webmanifest')
          ) {
            setNoCacheHtmlHeaders(res);
          } else if (/\.(png|jpg|jpeg|webp|gif|svg|ico)$/i.test(low)) {
            res.setHeader('Cache-Control', 'public, max-age=2592000, stale-while-revalidate=86400');
          } else if (/[\\/]assets[\\/]/i.test(low) && /\.(js|css)$/i.test(low)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (_req: ExpressRequest, res: ExpressResponse) => {
      setNoCacheHtmlHeaders(res);
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VJ Emma server listening on port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
