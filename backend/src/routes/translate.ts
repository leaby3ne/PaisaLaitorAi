import { Router } from 'express';
import { z } from 'zod';
import { runTranslationPipeline } from '../pipeline/index.js';

export const translateRouter = Router();

const translateRequestSchema = z.object({
  input: z.string().min(1),
  situationId: z.enum(['casa', 'parcero', 'vueltas', 'perros', 'otros']),
});

translateRouter.post('/', async (request, response, next) => {
  try {
    const parsed = translateRequestSchema.safeParse(request.body);

    if (!parsed.success) {
      response.status(400).json({
        error: 'invalid_request',
        message: 'Both input and situationId are required.',
      });
      return;
    }

    const body = parsed.data;

    const result = await runTranslationPipeline(body.input, body.situationId);
    response.json(result);
  } catch (error) {
    next(error);
  }
});