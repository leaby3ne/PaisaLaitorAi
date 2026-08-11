import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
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

  // Protects Gemini/OpenAI/ElevenLabs quota from being drained by a script or accidental loop —
  // 20 requests per 10 minutes per IP is generous for a real person using the demo (nobody does
  // 20 translations by hand that fast), but stops automated abuse cold.
  const apiRateLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: 'rate_limit_exceeded',
      message: 'Demasiadas solicitudes seguidas. Espera unos minutos e intenta de nuevo.',
    },
  });

  app.get('/', (_request, response) => {
    response.json({
      ok: true,
      message: 'Habla Real backend is running. Use /health or the API routes.',
    });
  });

  app.get('/health', (_request, response) => {
    response.json({ ok: true });
  });

  app.use('/api/translate', apiRateLimiter, translateRouter);
  app.use('/api/transcribe', apiRateLimiter, transcribeRouter);
  app.use('/api/tts', apiRateLimiter, ttsRouter);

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