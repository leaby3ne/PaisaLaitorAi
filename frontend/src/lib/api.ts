import type {
  ErrorResponseBody,
  TierId,
  TranscribeResponseBody,
  TranslateRequestBody,
  TranslateResponseBody,
} from './types';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:3001';


async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as ErrorResponseBody;
    return body.message ?? body.error ?? `Request failed (${response.status}).`;
  } catch {
    return `Request failed (${response.status}).`;
  }
}

export async function translateText(payload: TranslateRequestBody): Promise<TranslateResponseBody> {
  const response = await fetch(`${API_BASE_URL}/api/translate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  return (await response.json()) as TranslateResponseBody;
}

export async function transcribeAudio(audio: Blob): Promise<TranscribeResponseBody> {
  const formData = new FormData();
  formData.append('audio', audio, 'recording.webm');

  const response = await fetch(`${API_BASE_URL}/api/transcribe`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  return (await response.json()) as TranscribeResponseBody;
}

export async function synthesizeTier(text: string, tier: TierId): Promise<Blob> {
  const response = await fetch(`${API_BASE_URL}/api/tts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, tier }),
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  return await response.blob();
}
