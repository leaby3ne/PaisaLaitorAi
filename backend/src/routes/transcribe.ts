import multer from 'multer';
import { Router } from 'express';

const upload = multer({ storage: multer.memoryStorage() });

export const transcribeRouter = Router();

transcribeRouter.post('/', upload.single('audio'), async (_request, response) => {
  response.status(501).json({
    error: 'not_implemented',
    message: 'Transcription endpoint scaffolded but not implemented yet.',
  });
});