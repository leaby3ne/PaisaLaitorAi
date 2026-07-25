# Backend Deployment And Smoke Checks

This service is designed to deploy as a standalone Vercel backend project rooted at `backend`.

## Required Env Vars

Set all of these in Vercel project settings:

- `GEMINI_API_KEY`
- `GEMINI_MODEL` (optional; defaults in code)
- `OPENAI_API_KEY`
- `ELEVENLABS_API_KEY`
- `ELEVENLABS_VOICE_ID` (or tier-specific voice IDs below)
- `ELEVENLABS_VOICE_ID_TEXTBOOK` (optional)
- `ELEVENLABS_VOICE_ID_PAISA` (optional)
- `ELEVENLABS_VOICE_ID_NEA` (optional)
- `ELEVENLABS_MODEL_ID` (optional; defaults to `eleven_multilingual_v2`)
- `FRONTEND_ORIGIN` (must match frontend deployment URL)

## Local Pre-Deploy Validation

From `backend/`:

```bash
npm run build
npm run eval
npm run smoke
```

## Deploy

1. Create a Vercel project with root directory set to `backend`.
2. Keep `vercel.json` routing as-is (entrypoint `api/index.ts`).
3. Add env vars listed above.
4. Deploy.

## Production Smoke Checklist

Replace `$API_BASE_URL` with your backend URL:

```bash
export API_BASE_URL="https://<backend-project>.vercel.app"

curl -sS "$API_BASE_URL/health"

curl -sS -X POST "$API_BASE_URL/api/translate" \
  -H 'Content-Type: application/json' \
  -d '{"input":"are you still coming?","situationId":"parcero"}'

curl -sS -X POST "$API_BASE_URL/api/tts" \
  -H 'Content-Type: application/json' \
  -d '{"text":"Hola, ¿todo bien?","tier":"textbook"}' \
  --output /tmp/habla-real-tts.mp3
```

For `/api/transcribe`, send multipart audio:

```bash
curl -sS -X POST "$API_BASE_URL/api/transcribe" \
  -F "audio=@/absolute/path/to/sample.webm"
```

## Expected Results

- `/health` returns `{ "ok": true }`
- `/api/translate` returns 3 tiers and `lowConfidence`
- `/api/tts` returns `audio/mpeg`
- `/api/transcribe` returns `{ "text": "..." }`
