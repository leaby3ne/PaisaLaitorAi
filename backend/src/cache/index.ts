const translationCache = new Map<string, unknown>();
const audioCache = new Map<string, Buffer>();

export function getTranslationCache<T>(key: string): T | undefined {
  return translationCache.get(key) as T | undefined;
}

export function setTranslationCache<T>(key: string, value: T): void {
  translationCache.set(key, value);
}

export function getAudioCache(key: string): Buffer | undefined {
  return audioCache.get(key);
}

export function setAudioCache(key: string, value: Buffer): void {
  audioCache.set(key, value);
}