import express from 'express';
import { createApiRouter } from './apiApp';

export function createVercelApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);

  const apiRouter = createApiRouter();
  app.use('/api', apiRouter);
  app.use('/', apiRouter);

  return app;
}
