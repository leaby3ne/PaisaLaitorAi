import { Router } from 'express';

export const ttsRouter = Router();

ttsRouter.post('/', async (_request, response) => {
  response.status(501).json({
    error: 'not_implemented',
    message: 'Text-to-speech endpoint scaffolded but not implemented yet.',
  });
});