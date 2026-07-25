export function getGeminiModel(): string {
  return process.env.GEMINI_MODEL ?? 'gemini-2.5-flash';
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY);
}