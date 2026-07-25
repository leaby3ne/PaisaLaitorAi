import type {
  ErrorResponseBody,
  TierId,
  TranscribeResponseBody,
  TranslateRequestBody,
  TranslateResponseBody,
} from './types';

// Empty by default so requests use a relative path (e.g. "/api/translate"), proxied to the
// backend by Vite's dev server config below. That way the app works the same whether it's
// loaded from localhost or through a tunnel, without needing a second tunnel for the backend.
// Set VITE_API_BASE_URL explicitly only when the frontend and backend are on different origins
// (e.g. separate production deployments).
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '';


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
