import cors from 'cors';
import express from 'express';
import { translateRouter } from './routes/translate.js';
import { transcribeRouter } from './routes/transcribe.js';
import { ttsRouter } from './routes/tts.js';

export function createApp() {
  const app = express();

  app.use(
    cors({
      origin: process.env.FRONTEND_ORIGIN ?? 'http://localhost:5183',
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  app.get('/', (_request, response) => {
    response.json({
      ok: true,
      message: 'Habla Real backend is running. Use /health or the API routes.',
    });
  });

  app.get('/health', (_request, response) => {
    response.json({ ok: true });
  });

  app.use('/api/translate', translateRouter);
  app.use('/api/transcribe', transcribeRouter);
  app.use('/api/tts', ttsRouter);

  app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
    const message = error instanceof Error ? error.message : 'Unknown server error';
    response.status(500).json({
      error: 'internal_server_error',
      message,
    });
  });

  return app;
}

const app = createApp();

export default app;