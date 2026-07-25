import { Router } from 'express';
import { z } from 'zod';
import { getAudioCache, makeAudioCacheKey, setAudioCache } from '../cache/index.js';
import type { TtsRequestBody } from '../types.js';

export const ttsRouter = Router();

const ttsBodySchema = z.object({
  text: z.string().min(1).max(600),
  tier: z.enum(['textbook', 'paisa', 'nea']),
});

function getVoiceIdForTier(tier: TtsRequestBody['tier']): string {
  const byTier = {
    textbook: process.env.ELEVENLABS_VOICE_ID_TEXTBOOK,
    paisa: process.env.ELEVENLABS_VOICE_ID_PAISA,
    nea: process.env.ELEVENLABS_VOICE_ID_NEA,
  } as const;

  return byTier[tier] ?? process.env.ELEVENLABS_VOICE_ID ?? '';
}

async function synthesizeWithElevenLabs(text: string, voiceId: string): Promise<Buffer> {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) {
    throw new Error('ELEVENLABS_API_KEY is not configured.');
  }

  if (!voiceId) {
    throw new Error('ELEVENLABS_VOICE_ID is not configured.');
  }

  const upstream = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'audio/mpeg',
      'xi-api-key': apiKey,
    },
    body: JSON.stringify({
      text,
      model_id: process.env.ELEVENLABS_MODEL_ID ?? 'eleven_multilingual_v2',
    }),
  });

  if (!upstream.ok) {
    const bodyText = await upstream.text();
    throw new Error(`ElevenLabs TTS failed (${upstream.status}): ${bodyText}`);
  }

  return Buffer.from(await upstream.arrayBuffer());
}

ttsRouter.post('/', async (request, response, next) => {
  try {
    const parsed = ttsBodySchema.safeParse(request.body);

    if (!parsed.success) {
      response.status(400).json({
        error: 'invalid_request',
        message: 'Expected JSON body with text and tier fields.',
      });
      return;
    }

    const { text, tier } = parsed.data;
    const voiceId = getVoiceIdForTier(tier);
    const cacheKey = makeAudioCacheKey(text, voiceId);
    const cachedAudio = getAudioCache(cacheKey);

    const audioBuffer = cachedAudio ?? (await synthesizeWithElevenLabs(text, voiceId));
    if (!cachedAudio) {
      setAudioCache(cacheKey, audioBuffer);
    }

    response.setHeader('Content-Type', 'audio/mpeg');
    response.setHeader('Cache-Control', 'public, max-age=3600');
    response.status(200).send(audioBuffer);
  } catch (error) {
    next(error);
  }
});