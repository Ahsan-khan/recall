import express from 'express';
import { config } from './config.js';
import { pool } from './db.js';
import { router } from './routes.js';
import { weeklyPipelineDigest } from './services/assistant.js';

const app = express();
app.use(express.json({ limit: '1mb' }));

app.get('/health', async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ ok: true });
});

app.use('/api', router);

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Try again in a minute.' });
});

setInterval(() => {
  weeklyPipelineDigest()
    .then((digest) => console.log(`Pipeline digest ready (${digest.length} characters)`))
    .catch((err) => console.error('Pipeline digest failed', err));
}, config.digestIntervalMs);

app.listen(config.port, () => {
  console.log(`Fernway API listening on :${config.port}`);
});
