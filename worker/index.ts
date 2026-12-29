import { createServer } from 'node:http';
import { httpServerHandler } from 'cloudflare:node';
import express from 'express';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import {
  buildShareBotHtml,
  createApiRouter,
  resolveShareItemMetadata,
} from '../server/apiApp.js';

function getReqOrigin(req: ExpressRequest): string {
  const host = String(req.get('x-forwarded-host') || req.get('host') || '').trim();
  const protoRaw = String(req.get('x-forwarded-proto') || req.protocol || 'https')
    .split(',')[0]
    .trim();
  const proto = protoRaw === 'http' || protoRaw === 'https' ? protoRaw : 'https';
  return host ? `${proto}://${host}` : 'https://vjemma.site';
}

const app = express();
app.set('trust proxy', 1);

const apiRouter = createApiRouter();
app.use('/api', apiRouter);

// Keep root POST callback alias in case a legacy webhook posts to "/"
app.post('/', (req, res, next) => {
  const qIdx = req.url.indexOf('?');
  const qs = qIdx >= 0 ? req.url.slice(qIdx) : '';
  req.url = `/gosentepay/callback${qs}`;
  return apiRouter(req, res, next);
});

const handleShare = async (req: ExpressRequest, res: ExpressResponse) => {
  try {
    const rawId = decodeURIComponent(String(req.params.id || '').trim());
    const rawVer = decodeURIComponent(String(req.params.ver || '').trim());
    const origin = getReqOrigin(req);
    const ua = String(req.get('user-agent') || '');
    const isBot =
      /whatsapp|facebookexternalhit|facebot|meta-externalagent|twitterbot|telegrambot|slackbot|discordbot|linkedinbot|applebot|pinterest|googlebot|bingbot|bot\b|crawler|spider|preview/i.test(
        ua
      );
    const meta = await resolveShareItemMetadata(rawId, origin, isBot);
    const html = buildShareBotHtml(meta, origin, ua, rawVer);
    res.status(200);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Vary', 'User-Agent');
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.send(html);
  } catch {
    res.redirect(302, '/');
  }
};

app.get('/share/:id', handleShare);
app.get('/share/:id/:ver', handleShare);
app.get('/share-poster/:file', (req, res, next) => {
  const qIdx = req.url.indexOf('?');
  const qs = qIdx >= 0 ? req.url.slice(qIdx) : '';
  req.url = `/share-poster/${encodeURIComponent(String(req.params.file || ''))}${qs}`;
  return apiRouter(req, res, next);
});

const PORT = 8080;
const server = createServer(app);
server.listen(PORT);

export default httpServerHandler({ port: PORT });
