import type { TranslateLogPayload } from './types.js';

export function logTranslateRequest(payload: TranslateLogPayload): void {
  console.log(
    JSON.stringify({
      event: 'translate_request',
      timestamp: new Date().toISOString(),
      ...payload,
    }),
  );
}