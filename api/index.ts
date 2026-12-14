import 'dotenv/config';
import express from 'express';
import { initializeDatabase } from '../src/database/db.ts';
import { createApiRouter } from '../src/backend/apiRouter.ts';

let dbInitialized = false;
function ensureDatabase() {
  if (!dbInitialized) {
    initializeDatabase();
    dbInitialized = true;
  }
}

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use((_req, _res, next) => {
  ensureDatabase();
  next();
});

const apiRouter = createApiRouter();
app.use('/api', apiRouter);
app.use('/', apiRouter);

export default app;
