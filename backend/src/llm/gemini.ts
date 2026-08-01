import { z } from 'zod';

export function getGeminiModel(): string {
  return process.env.GEMINI_MODEL ?? 'gemini-2.5-flash';
}

// Judgment tasks (intent extraction, validation) don't need the main model's heavier reasoning
// and aren't shown few-shot translation examples to copy from, so a lighter/faster model is safe here.
// Tasks that generate translation text from retrieved examples (generation, repair) should keep
// using getGeminiModel() instead — testing showed lighter models are prone to copying those examples
// verbatim instead of translating the actual input.
export function getFastGeminiModel(): string {
  return process.env.GEMINI_MODEL_FAST ?? 'gemini-3.5-flash-lite';
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY);
}

const geminiResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z.array(
              z.object({
                text: z.string().optional(),
              }),
            ),
          })
          .optional(),
      }),
    )
    .optional(),
});

interface GeminiStructuredJsonRequest {
  systemInstruction: string;
  prompt: string;
  responseSchema: Record<string, unknown>;
  temperature?: number;
  model?: string;
}

async function postGemini(request: GeminiStructuredJsonRequest): Promise<unknown> {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured.');
  }

  const model = request.model ?? getGeminiModel();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: request.systemInstruction }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: request.prompt }],
        },
      ],
      generationConfig: {
        temperature: request.temperature ?? 0.2,
        responseMimeType: 'application/json',
        responseSchema: request.responseSchema,
      },
    }),
  });

  if (!response.ok) {
    const bodyText = await response.text();
    throw new Error(`Gemini request failed (${response.status}): ${bodyText}`);
  }

  return response.json();
}

function extractJsonText(payload: unknown): string {
  const parsed = geminiResponseSchema.parse(payload);
  const text = parsed.candidates?.[0]?.content?.parts?.[0]?.text;

  if (!text) {
    throw new Error('Gemini returned no JSON payload in the first candidate part.');
  }

  return text;
}

// A 429 (rate limit) will not be fixed by immediately retrying — it just burns twice the quota
// in the same window and makes the situation worse. Only retry transient errors (parsing hiccups,
// momentary network issues), and give those a brief pause before trying again.
function isRateLimitError(error: unknown): boolean {
  return error instanceof Error && error.message.includes('(429)');
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function generateStructuredGeminiJson<T>(
  request: GeminiStructuredJsonRequest,
  parser: (value: unknown) => T,
): Promise<T> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const rawPayload = await postGemini(request);
      const jsonText = extractJsonText(rawPayload);
      return parser(JSON.parse(jsonText));
    } catch (error) {
      lastError = error;

      if (isRateLimitError(error)) {
        throw error;
      }

      if (attempt === 1) {
        await delay(400);
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Gemini structured request failed.');
}