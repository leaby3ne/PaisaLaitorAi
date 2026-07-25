# Build Plan — Three-Team Parallel Build

How to build Habla Real from an empty repository with three teams working in parallel, with minimal blocking and minimal merge conflicts. Read `product-proposal.md` for the why; this document is the execution plan, ownership map, feature list, endpoint contract, and deployment sequence.

## The split

Use directory ownership first, then phase gates for the small shared seams.

- **UI team owns `/frontend`.** They build the interface, state flow, audio UX, and all client-side error handling.
- **Team 2 owns the translation core in `/backend/src/{pipeline,corpus,llm}` plus `backend/src/types.ts` and `backend/src/routes/translate.ts`.** They own intent extraction, retrieval, generation, validation, repair, and the translate contract.
- **Team 3 owns backend integration and delivery in `backend/src/routes/{transcribe.ts,tts.ts}`, `backend/src/{cache,app.ts,index.ts,logging.ts}`, `/backend/eval`, and deployment config.** They own STT, TTS, caching, eval runners, health checks, app wiring, and Vercel deployment.

That split is deliberate:

- The UI team stays entirely out of backend files.
- Team 2 and Team 3 both work in `/backend`, but in different subtrees with one explicit seam: Team 2 exports pure translation logic; Team 3 mounts it into the app and deploys it.
- The main conflict risk becomes the request/response contract, so that contract is frozen first and changed only by explicit joint decision.

Do not split by "prompts vs backend" or "frontend plus some backend." That creates overlap in the exact files most likely to churn.

## Full feature list

This is the complete planned feature surface for the hackathon build. Anything not listed here is out of scope unless deliberately added later.

1. Text input for English phrases.
2. Situation chips for `Problemas en casa`, `Con un parcero`, `Resolviendo vueltas`, `Tirar los perros`, and `Otros`.
3. Optional voice input using Whisper STT.
4. Intent extraction with `{ literal_meaning, speech_act, relationship, desired_tone, risk, context_confidence }`.
5. Retrieval from a curated phrase bank filtered by situation tags.
6. One grounded generation call that returns `Textbook`, `Paisa`, and `Nea` tiers together.
7. Per-tier explanations and `usedLexicon` traceability.
8. `appropriateWhen` and `avoidWhen` guidance for risky registers.
9. Low-confidence UI banner when situation inference is uncertain.
10. Deterministic validation checks before rendering output.
11. Targeted LLM validation and single-tier repair when needed.
12. Safe fallback to plain natural Spanish when regional wording is not well grounded.
13. Three result cards in the frontend.
14. On-demand TTS playback per card.
15. Translation caching and audio caching.
16. Structured request logging for retrieval, validation, and repair outcomes.
17. Eval runner plus curated evaluation cases.
18. Vocabulary smoke test coverage for common demo scenarios.
19. Responsive UI and inline error states for every async path.
20. Deployment to Vercel with separate frontend and backend projects.

## Ground rules

1. **Contract changes are joint decisions, made synchronously.** If any team needs to change a request or response field after Phase 0, stop and agree first.
2. **Types are duplicated, not shared, by design.** `backend/src/types.ts` and `frontend/src/lib/types.ts` intentionally mirror each other instead of importing from a shared package.
3. **App bootstrap has one owner.** Team 3 owns `backend/src/app.ts` and `backend/src/index.ts`. Team 2 should export pure functions and routers that Team 3 mounts.
4. **Deployment config has one owner.** Team 3 owns Vercel config, environment-variable checklists, and release smoke tests.
5. **Never commit real API keys.** Commit `.env.example`, not `.env`.
6. **Each checkpoint requires a live run.** A phase is not done because code compiles; it is done when the feature works in browser or terminal.

## Phase 0 — Contract Freeze And Ownership Map (all teams, ~45 min)

Do this together before anyone branches off.

### Repo scaffold

```bash
mkdir habla-real && cd habla-real && git init

# Frontend
npm create vite@latest frontend -- --template react-ts
cd frontend && npm install react react-dom && cd ..

# Backend
mkdir -p backend/src/{routes,pipeline,corpus,cache,llm} backend/eval backend/api
cd backend && npm init -y && cd ..
```

Set `"type": "module"` in `backend/package.json`. The backend is ESM, so relative TypeScript imports use `.js` extensions.

Root `.gitignore`:

```gitignore
node_modules
dist
dist-ssr
*.local
.DS_Store

# Secrets
.env
.env.*
!.env.example
```

### Pin the frontend dev port

In `frontend/vite.config.ts`:

```ts
export default defineConfig({
  plugins: [react()],
  server: { port: 5183, strictPort: true },
})
```

### API and endpoint contract

Freeze this contract before splitting work.

```ts
type SituationId = 'casa' | 'parcero' | 'vueltas' | 'perros' | 'otros';
type TierId = 'textbook' | 'paisa' | 'nea';

interface TierResult {
  translation: string;
  explanation: string;
  usedLexicon: string[];
  appropriateWhen?: string;
  avoidWhen?: string;
}

interface TranslateRequestBody {
  input: string;
  situationId: SituationId;
}

interface TranslateResponseBody {
  tiers: Record<TierId, TierResult>;
  lowConfidence: boolean;
}

interface TranscribeResponseBody {
  text: string;
}

interface TtsRequestBody {
  text: string;
  tier: TierId;
}
```

Endpoint inventory:

| Endpoint | Method | Purpose | Request | Response | Owner |
| --- | --- | --- | --- | --- | --- |
| `/health` | `GET` | Smoke check for local/dev/prod backend health | none | `{ ok: true }` | Team 3 |
| `/api/translate` | `POST` | Main text translation pipeline | `TranslateRequestBody` | `TranslateResponseBody` | Team 2 |
| `/api/transcribe` | `POST` | Speech-to-text from mic upload | multipart `audio` file | `TranscribeResponseBody` | Team 3 |
| `/api/tts` | `POST` | Text-to-speech for a selected tier | `TtsRequestBody` | `audio/mpeg` | Team 3 |

Error contract for every non-2xx response:

```ts
interface ErrorResponseBody {
  error: string;
  message?: string;
}
```

### File-purpose inventory

This repo is TypeScript-first, so the canonical file-purpose map is for `.ts` and `.json` files rather than `.py`. If a Python utility is added later, document it the same way before handing it off.

| File | Purpose | Owner |
| --- | --- | --- |
| `frontend/src/App.tsx` | Top-level app state, loading/error flow, card rendering | UI team |
| `frontend/src/lib/types.ts` | Frontend copy of API contract types | UI team |
| `frontend/src/lib/api.ts` | Typed HTTP wrappers for translate, transcribe, and TTS | UI team |
| `frontend/src/components/*` | Situation chips, input form, mic controls, tier cards, banners | UI team |
| `backend/src/types.ts` | Backend copy of API contract types | Team 2 |
| `backend/src/llm/gemini.ts` | Gemini structured-output wrapper | Team 2 |
| `backend/src/corpus/situations.ts` | Situation chip to `{ relationship, stakes, tone, label }` map | Team 2 |
| `backend/src/corpus/phrase-bank.json` | Grounding examples for Paisa and Nea generation | Team 2 |
| `backend/src/corpus/retrieval.ts` | Filter and rank phrase-bank examples | Team 2 |
| `backend/src/pipeline/intent.ts` | Structured intent extraction | Team 2 |
| `backend/src/pipeline/generate.ts` | One-call three-tier generation | Team 2 |
| `backend/src/pipeline/validate.ts` | Deterministic validation plus LLM validator | Team 2 |
| `backend/src/pipeline/index.ts` | End-to-end translate pipeline orchestration | Team 2 |
| `backend/src/routes/translate.ts` | HTTP route for `/api/translate` | Team 2 |
| `backend/src/routes/transcribe.ts` | Whisper upload handling and retry behavior | Team 3 |
| `backend/src/routes/tts.ts` | ElevenLabs synthesis and audio response | Team 3 |
| `backend/src/cache/index.ts` | Translation/audio cache helpers | Team 3 |
| `backend/src/logging.ts` | Structured request logging | Team 3 |
| `backend/src/app.ts` | Express app assembly shared by local server and Vercel | Team 3 |
| `backend/src/index.ts` | Local development server entrypoint | Team 3 |
| `backend/api/index.ts` | Vercel serverless entrypoint importing `app.ts` | Team 3 |
| `backend/eval/cases.json` | Main evaluation set | Team 3 |
| `backend/eval/vocab-cases.json` | Demo-oriented vocabulary smoke tests | Team 3 |
| `backend/eval/run-eval.ts` | Eval runner script | Team 3 |
| `backend/eval/run-smoke.ts` | Fast smoke test runner | Team 3 |
| `frontend/.env.example` | Frontend runtime environment template | UI team |
| `backend/.env.example` | Backend runtime environment template | Team 3 |
| `frontend/vercel.json` or project settings | Frontend Vercel build config | UI team + Team 3 review |
| `backend/vercel.json` or project settings | Backend Vercel routing/runtime config | Team 3 |

### Shared environment variables

`backend/.env.example`

```env
PORT=3001
GEMINI_API_KEY=
GEMINI_MODEL=
OPENAI_API_KEY=
ELEVENLABS_API_KEY=
ELEVENLABS_VOICE_ID=
FRONTEND_ORIGIN=http://localhost:5183
```

`frontend/.env.example`

```env
VITE_API_BASE_URL=http://localhost:3001
```

**Phase 0 exit criteria:** scaffold committed, types frozen in both apps, file ownership agreed, local ports fixed, and every required environment variable documented.

## Phase 1 — Vertical Slice (parallel, ~90 min)

Goal: text translation works end to end in the browser, with the UI using the real backend route.

### UI team

1. Build the main app shell, textarea, situation chips, translate button, loading state, and result cards in `frontend/src/App.tsx` and `frontend/src/components/*`.
2. Implement `frontend/src/lib/api.ts` using the frozen contract.
3. Start with hardcoded mock `TranslateResponseBody` data so the UI can be completed before backend integration.
4. Add inline error banners and empty-input handling from the start.

### Team 2

1. Implement `backend/src/llm/gemini.ts` with structured JSON output and server-side schema validation.
2. Implement `backend/src/corpus/situations.ts` and seed `backend/src/corpus/phrase-bank.json`.
3. Implement `backend/src/corpus/retrieval.ts`.
4. Implement `backend/src/pipeline/intent.ts`.
5. Implement `backend/src/pipeline/generate.ts`.
6. Implement `backend/src/pipeline/index.ts` with `extractIntent -> retrieveExamples -> generateTiers`.
7. Implement `backend/src/routes/translate.ts`.

### Team 3

1. Implement `backend/src/app.ts` and mount a placeholder `translateRouter` from Team 2 plus `GET /health`.
2. Implement `backend/src/index.ts` so the backend runs locally on port `3001`.
3. Add shared backend error handling and JSON error shape enforcement.
4. Create `backend/api/index.ts` as the future Vercel adapter, even if deployment is not wired yet.
5. Keep logging lightweight but present, so Team 2 can see request flow while iterating.

### Checkpoint 1 (all teams, ~15 min)

- [ ] Browser flow works for typed input using the real `/api/translate` endpoint.
- [ ] UI no longer depends on mock translation data.
- [ ] `curl` against `/health` and `/api/translate` succeeds.
- [ ] Zero conflicts appear outside the agreed ownership seams.

## Phase 2 — Robust Translation Plus Voice (parallel, ~90 min)

Goal: the pipeline validates itself, voice input works, and each result card can speak.

### UI team

1. Add mic recording with `getUserMedia` and `MediaRecorder`.
2. Wire transcription results back into the input field.
3. Add per-tier Listen buttons with disabled/loading states.
4. Add visible handling for mic denial, transcription failure, and TTS failure.

### Team 2

1. Implement `backend/src/pipeline/validate.ts` for deterministic checks and targeted LLM validation.
2. Add single-tier repair behavior.
3. Update `backend/src/pipeline/index.ts` to validate after generation and repair failing tiers only.
4. Add the low-confidence behavior when inferred situation confidence is weak.

### Team 3

1. Implement `backend/src/routes/transcribe.ts` using Whisper with retry on transient 5xx failures.
2. Implement `backend/src/routes/tts.ts` using ElevenLabs and `audio/mpeg` responses.
3. Implement `backend/src/cache/index.ts` for translation and audio caches.
4. Extend `backend/src/logging.ts` to emit `{ intent, retrievedIds, deterministicIssues, validation, repairedTiers }`.
5. Mount transcribe and TTS routes in `backend/src/app.ts`.

### Checkpoint 2 (all teams, ~20 min)

- [ ] Speak into the mic and see the transcript populate the input.
- [ ] Translate from that transcript and render three tiers.
- [ ] Click Listen on each tier and hear audio.
- [ ] Trigger a validation failure and confirm repair happened in logs.
- [ ] Kill the backend and confirm the UI shows an error banner instead of hanging.

## Phase 3 — Corpus, Eval, And UI Polish (parallel, ~75 min)

Goal: raise output quality and stabilize demo behavior.

### UI team

1. Make the results layout responsive for laptop and phone widths.
2. Verify keyboard flow and basic accessibility.
3. Review every error state end to end.
4. Add low-confidence and risky-register banners with final copy.

### Team 2

1. Expand `backend/src/corpus/phrase-bank.json` to roughly 10-12 entries per situation.
2. Improve retrieval ranking if new corpus depth exposes weak matches.
3. Review failures from the eval set and fix corpus or prompt issues at the source.

### Team 3

1. Build `backend/eval/cases.json` with at least 15-20 cases across all situations.
2. Implement `backend/eval/run-eval.ts` and `backend/eval/run-smoke.ts`.
3. Add deployment-ready environment-variable docs and smoke-test steps.
4. Dry-run the Vercel backend adapter locally if possible.

### Checkpoint 3 (all teams, ~20 min)

- [ ] Eval runner completes and exposes no obviously fixable failures.
- [ ] Smoke tests cover the main demo phrases.
- [ ] UI is responsive and error states are visible.
- [ ] No committed secrets or debug-only hacks remain.

## Phase 4 — Deployment To Vercel (Team 3 lead, all teams support, ~60 min)

Use **two Vercel projects**, not one. That keeps frontend and backend deploys independent and reduces configuration overlap.

### Frontend Vercel project

- Root directory: `frontend`
- Framework preset: Vite
- Required env var: `VITE_API_BASE_URL=https://<backend-project>.vercel.app`
- Owner: UI team for final browser QA, Team 3 for project setup review

### Backend Vercel project

- Root directory: `backend`
- Runtime entry: `api/index.ts`
- Purpose: thin serverless adapter that imports the Express app from `backend/src/app.ts`
- Required env vars: `GEMINI_API_KEY`, `GEMINI_MODEL`, `OPENAI_API_KEY`, `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`, `FRONTEND_ORIGIN`
- `FRONTEND_ORIGIN` must point to the deployed frontend Vercel URL
- Owner: Team 3

### Deployment sequence

1. Team 3 deploys the backend Vercel project first and verifies `/health`, `/api/translate`, `/api/transcribe`, and `/api/tts` remotely.
2. UI team points `VITE_API_BASE_URL` at the deployed backend URL and deploys the frontend project.
3. Team 2 runs translation-specific smoke checks against production to confirm generation, validation, and repair all still behave under serverless execution.

### Production smoke checklist

- [ ] `GET /health` returns success on the deployed backend.
- [ ] `POST /api/translate` returns three tiers for a rehearsed demo phrase.
- [ ] `POST /api/transcribe` accepts a short audio clip.
- [ ] `POST /api/tts` returns playable audio.
- [ ] Frontend can complete text and voice flows against the production backend.
- [ ] CORS is limited to the deployed frontend origin and local dev origin if intentionally allowed.

## Branching strategy

- `main` stays demoable.
- Use short-lived phase branches such as `phase-1-ui`, `phase-1-core`, and `phase-1-platform`.
- Merge at each checkpoint after the live run, not after each isolated task.
- If the contract changes, branch work pauses until both type files and all affected call sites are updated together.

## Risk register

| Risk | Mitigation |
| --- | --- |
| Team 2 and Team 3 both edit backend bootstrap files | Keep `app.ts`, `index.ts`, route mounting, and deploy config owned only by Team 3 |
| Frontend and backend drift on response fields | Freeze contract in Phase 0 and duplicate types manually in both apps |
| Vercel deployment work starts too late | Create `backend/api/index.ts` in Phase 1, not at the end |
| Voice endpoints work locally but fail in deployment | Run remote smoke tests for `/api/transcribe` and `/api/tts` before frontend sign-off |
| Nea output becomes caricatured under prompt changes | Keep validator/repair flow and grow the eval set before demo polish |
| Merge conflicts spike around shared docs or env files | Team 3 owns deployment/env docs; all teams review but one team edits |

## Final demo checklist

- [ ] Type a phrase, choose a situation, and get three grounded tiers.
- [ ] Use the mic and translate from speech.
- [ ] Play audio for each tier.
- [ ] Show one low-confidence or risky-register warning case.
- [ ] Run eval and smoke checks before the demo.
- [ ] Verify the full flow on deployed Vercel URLs, not only localhost.
