import multer from 'multer';
import { Router } from 'express';
import type { TranscribeResponseBody } from '../types.js';

const upload = multer({ storage: multer.memoryStorage() });

export const transcribeRouter = Router();

function isTransientStatus(status: number): boolean {
  return status >= 500 && status < 600;
}

async function callWhisper(file: Express.Multer.File): Promise<TranscribeResponseBody> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is not configured.');
  }

  let lastStatus = 0;
  let lastBody = '';

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const formData = new FormData();
    const blob = new Blob([new Uint8Array(file.buffer)], { type: file.mimetype || 'audio/webm' });
    formData.append('file', blob, file.originalname || 'recording.webm');
    formData.append('model', 'whisper-1');

    const upstream = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: formData,
    });

    if (upstream.ok) {
      const payload = (await upstream.json()) as { text?: string };
      const text = payload.text?.trim();

      if (!text) {
        throw new Error('Whisper returned an empty transcription.');
      }

      return { text };
    }

    lastStatus = upstream.status;
    lastBody = await upstream.text();

    if (!isTransientStatus(upstream.status)) {
      break;
    }
  }

  throw new Error(`Whisper transcription failed (${lastStatus}): ${lastBody}`);
}

transcribeRouter.post('/', upload.single('audio'), async (request, response, next) => {
  try {
    const file = request.file;
    if (!file) {
      response.status(400).json({
        error: 'invalid_request',
        message: 'Missing audio file upload. Use multipart field name "audio".',
      });
      return;
    }

    const transcript = await callWhisper(file);
    response.json(transcript);
  } catch (error) {
    next(error);
  }
});