# Backend Deployment And Smoke Checks

The backend supports two production targets:

- **Vercel** — serverless Express via `api/index.ts` (long-running `src/index.ts` is for local dev and Render only).
- **Render** — persistent Node web service via `npm start` after `npm run build`.

## Required Env Vars

Set all of these in your hosting provider:

- `GEMINI_API_KEY`
- `GEMINI_MODEL` (optional; defaults to `gemini-2.5-flash` in code)
- `OPENAI_API_KEY`
- `ELEVENLABS_API_KEY`
- `ELEVENLABS_VOICE_ID` (or tier-specific voice IDs below)
- `ELEVENLABS_VOICE_ID_TEXTBOOK` (optional)
- `ELEVENLABS_VOICE_ID_PAISA` (optional)
- `ELEVENLABS_VOICE_ID_NEA` (optional)
- `ELEVENLABS_MODEL_ID` (optional; defaults to `eleven_multilingual_v2`)
- `FRONTEND_ORIGIN` (must match the deployed frontend URL exactly, for CORS)

Render also sets `PORT` automatically. Local dev and Render use `HOST=0.0.0.0` so the process is reachable outside localhost.

## Local Pre-Deploy Validation

From `backend/`:

```bash
npm install
npm run build
npm run eval
npm run smoke
```

## Deploy To Vercel

1. Create a Vercel project with root directory set to `backend`.
2. Keep `vercel.json` routing as-is (entrypoint `api/index.ts`).
3. Add the env vars listed above.
4. Set `FRONTEND_ORIGIN` to your frontend Vercel URL (e.g. `https://habla-real.vercel.app`).
5. Deploy.

**Note:** Translation requests run several LLM calls. On Vercel Hobby, function timeout is ~10s — upgrade to Pro or use Render if requests time out.

## Deploy To Render

Option A — use the repo blueprint:

1. In Render, create a **Blueprint** from this repo.
2. It reads `render.yaml` and creates the `habla-real-api` web service.
3. Fill in the secret env vars in the Render dashboard (`GEMINI_API_KEY`, `OPENAI_API_KEY`, etc.).
4. Set `FRONTEND_ORIGIN` to your frontend URL once it is deployed.

Option B — manual web service:

1. Create a **Web Service** with root directory `backend`.
2. **Build command:** `npm install && npm run build`
3. **Start command:** `npm start`
4. **Health check path:** `/health`
5. Add env vars from the list above. Do **not** use `api/index.ts` as the start entrypoint.

After deploy, point the frontend at the Render URL:

```env
VITE_API_BASE_URL=https://<your-service>.onrender.com
```

## Frontend Env (Vercel or Render static site)

Set at **build time**:

```env
VITE_API_BASE_URL=https://<your-backend-url>
```

## Production Smoke Checklist

Replace `$API_BASE_URL` with your backend URL:

```bash
export API_BASE_URL="https://<backend-host>"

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
