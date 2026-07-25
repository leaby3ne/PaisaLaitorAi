import { Router } from 'express';
import { runTranslationPipeline } from '../pipeline/index.js';
import type { TranslateRequestBody } from '../types.js';

export const translateRouter = Router();

translateRouter.post('/', async (request, response, next) => {
  try {
    const body = request.body as Partial<TranslateRequestBody>;

    if (!body.input || !body.situationId) {
      response.status(400).json({
        error: 'invalid_request',
        message: 'Both input and situationId are required.',
      });
      return;
    }

    const result = await runTranslationPipeline(body.input, body.situationId);
    response.json(result);
  } catch (error) {
    next(error);
  }
});