import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import { pino } from 'pino';
import { pinoHttp } from 'pino-http';
import { ZodError } from 'zod';
import { config } from './config';
import { findSession, NotFoundError, type Session } from './db';
import { router } from './routes';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by requireSession on every /api route. */
      auth: Session;
    }
  }
}

const log = pino({ level: config.NODE_ENV === 'production' ? 'info' : 'debug' });

const requireSession: RequestHandler = async (req, res, next) => {
  const header = req.get('authorization') ?? '';
  const session = header.startsWith('Bearer ') ? await findSession(header.slice('Bearer '.length)) : null;
  if (!session) {
    res.status(401).json({ error: 'Your session has expired. Sign in again.' });
    return;
  }
  req.auth = session;
  next();
};

const handleErrors: ErrorRequestHandler = (error, req, res, _next) => {
  if (error instanceof ZodError) {
    res.status(400).json({ error: 'The request is missing a field or has a wrong value.', issues: error.issues });
    return;
  }
  if (error instanceof NotFoundError) {
    res.status(404).json({ error: error.message });
    return;
  }
  req.log.error({ err: error }, 'request failed');
  res.status(500).json({ error: 'Something went wrong on our side. Try again in a minute.' });
};

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '256kb' }));
app.use(pinoHttp({ logger: log }));

app.get('/healthz', (_req, res) => {
  res.json({ ok: true });
});
app.use('/api', requireSession, router);
app.use(handleErrors);

app.listen(config.PORT, () => {
  log.info({ port: config.PORT }, 'Pipewright API listening');
});
