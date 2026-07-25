import { createHash } from 'node:crypto';

const translationCache = new Map<string, unknown>();
const audioCache = new Map<string, Buffer>();
const MAX_TRANSLATION_CACHE_ITEMS = 500;
const MAX_AUDIO_CACHE_ITEMS = 300;

function evictOldestIfNeeded<T>(map: Map<string, T>, maxItems: number): void {
  while (map.size > maxItems) {
    const oldestKey = map.keys().next().value;
    if (!oldestKey) {
      return;
    }
    map.delete(oldestKey);
  }
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function makeTranslationCacheKey(input: string, situationId: string, promptVersion = 'v1'): string {
  return sha256(`${promptVersion}::${situationId}::${input.trim().toLowerCase()}`);
}

export function makeAudioCacheKey(text: string, voiceId: string): string {
  return sha256(`${voiceId}::${text.trim()}`);
}

export function getTranslationCache<T>(key: string): T | undefined {
  return translationCache.get(key) as T | undefined;
}

export function setTranslationCache<T>(key: string, value: T): void {
  translationCache.set(key, value);
  evictOldestIfNeeded(translationCache, MAX_TRANSLATION_CACHE_ITEMS);
}

export function getAudioCache(key: string): Buffer | undefined {
  return audioCache.get(key);
}

export function setAudioCache(key: string, value: Buffer): void {
  audioCache.set(key, value);
  evictOldestIfNeeded(audioCache, MAX_AUDIO_CACHE_ITEMS);
}