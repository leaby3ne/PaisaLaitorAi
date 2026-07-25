# Build Plan — Two-Engineer Parallel Build

How to build Habla Real from an empty repository with two engineers working in parallel, with minimal blocking and near-zero file conflicts. Read `product-proposal.md` for the *why*; this document is the *how* and *in what order*.

## The split

**Engineer A owns `/backend`. Engineer B owns `/frontend`.** That's the whole allocation strategy, and it's deliberate:

- The two directories share almost no files — normal work by each engineer touches zero lines the other engineer touches, so there is close to nothing to merge-conflict over.
- The only thing that couples them is the HTTP/JSON contract between the two, which is small, gets fixed once at the very start (Phase 0), and rarely changes after that.
- Each side can be fully built and tested in isolation: backend via `curl`/the eval script, frontend against a mocked API response matching the frozen contract. Neither engineer is ever blocked waiting on the other's code to exist — only, briefly, on the other's *interface* being agreed.

This mirrors the actual repo layout enforced in `AGENTS.md`: frontend never touches pipeline logic, backend never renders UI. If you're tempted to split some other way (e.g. "person 1 does prompts, person 2 does everything else"), don't — any split that puts two people's hands in `/backend/src/pipeline` at the same time reintroduces the conflict surface this plan is designed to avoid.

Work is roughly even: the backend side carries the LLM pipeline (harder, more iterative, more novel) but less UI surface; the frontend side carries less novel logic but real complexity in audio capture, async state, and error handling. Neither person is idle waiting on the other after Phase 0.

## Ground rules

1. **Contract changes are joint decisions, made synchronously.** If either engineer needs to change a field in the shared request/response shape after Phase 0, that's a 2-minute conversation before either of you touches code — not a silent edit discovered at integration time.
2. **Types are duplicated, not shared, by design.** `backend/src/types.ts` and `frontend/src/lib/types.ts` are two separate files with the same shapes. This is intentional (see `AGENTS.md` § Style) — a shared `/shared` package would be one more place for both engineers' edits to collide. Keeping them separate means each engineer's file only ever has one author.
3. **Branch per phase, not per person.** `git checkout -b phase-1`, both engineers commit to it (in their own directories), merge to `main` at the checkpoint. This keeps `main` always in a demoable state and gives you a natural rollback point if a phase goes sideways.
4. **Never commit real API keys.** `.env` is gitignored from the first commit (see Phase 0) — only `.env.example` with empty values is tracked.
5. **A checkpoint isn't done until both people have seen it work**, live, in a browser or terminal — not "I'm pretty sure it works," an actual run.

---

## Phase 0 — Contract Freeze (together, ~30 min)

Do this part in the same room/call. Everything after this is parallel.

### Repo scaffold

```bash
mkdir habla-real && cd habla-real && git init

# Frontend
npm create vite@latest frontend -- --template react-ts
cd frontend && npm install react react-dom && cd ..

# Backend
mkdir -p backend/src/{routes,pipeline,corpus,cache,llm} backend/eval
cd backend && npm init -y && cd ..
```

Set `"type": "module"` in `backend/package.json` — the whole backend is ESM, and every relative import needs a `.js` extension in TypeScript source (Node's ESM resolution requires it even though the files are `.ts`).

Root `.gitignore` (write this before the first commit, not after):

```gitignore
node_modules
dist
dist-ssr
*.local
.DS_Store

# Secrets — never commit real API keys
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

Do this now, not later. The backend's CORS will be locked to one origin (`http://localhost:5183`) — if the frontend ever starts on Vite's default `5173` instead (easy to do by running plain `npm run dev` without a port flag), every request silently fails CORS with a generic "Failed to fetch" that gives no hint the port is the problem. Pinning the port in config means `npm run dev` always does the right thing, no flag to remember.

### The API contract

This is the one artifact both engineers must agree on before splitting up. Write it down (in this file, a shared doc, whatever) and treat it as frozen for Phase 1:

```ts
type SituationId = 'casa' | 'parcero' | 'vueltas' | 'perros' | 'otros';
type TierId = 'textbook' | 'paisa' | 'nea';

interface TierResult {
  translation: string;
  explanation: string;
  usedLexicon: string[];
  appropriateWhen?: string;   // paisa/nea only
  avoidWhen?: string;         // paisa/nea only
}

// POST /api/translate
interface TranslateRequestBody {
  input: string;
  situationId: SituationId;
}
interface TranslateResponseBody {
  tiers: Record<TierId, TierResult>;
  lowConfidence: boolean;   // true => show "assuming this is casual — tap to adjust"
}

// POST /api/transcribe — multipart/form-data, field name "audio"
interface TranscribeResponseBody {
  text: string;
}

// POST /api/tts
interface TtsRequestBody {
  text: string;
  tier: TierId;
}
// response: audio/mpeg binary, not JSON
```

Also agree on:
- **Base URL / port:** backend on `3001`, frontend on `5183`, frontend reads the backend URL from `VITE_API_BASE_URL`.
- **Error shape:** every non-2xx response is JSON `{ error: string, message?: string }`. The frontend renders `message ?? error` in an inline banner — never a silent failure, never a raw stack trace to the user.
- **The five situation chips and their labels** (`casa` = "Problemas en casa", `parcero` = "Con un parcero", `vueltas` = "Resolviendo vueltas", `perros` = "Tirar los perros", `otros` = "Otros") — Engineer B needs these for the UI, Engineer A needs them for the corpus tags. Get this list correct now; changing a chip's underlying id later touches both sides.

Once this is written down, split up. Engineer A creates `backend/src/types.ts` with these interfaces; Engineer B creates the matching `frontend/src/lib/types.ts`. From here, neither engineer needs anything from the other until Checkpoint 1.

### Secrets checklist

Both `backend/.env.example` and `backend/.env` (gitignored) should list every key you'll need, filled with placeholders in the example:

```env
PORT=3001
GEMINI_API_KEY=
GEMINI_MODEL=            # optional, defaults to gemini-2.5-flash
OPENAI_API_KEY=          # Whisper STT
ELEVENLABS_API_KEY=
ELEVENLABS_VOICE_ID=
FRONTEND_ORIGIN=http://localhost:5183
```

Get real keys provisioned now (Google AI Studio for Gemini, OpenAI platform, ElevenLabs) — don't let key provisioning become a Phase 2 blocker for whoever needs STT/TTS.

**Phase 0 exit criteria:** repo pushed with the scaffold above, `.gitignore` committed before any `.env`, contract types exist verbatim in both `backend/src/types.ts` and `frontend/src/lib/types.ts`, both engineers have working API keys.

---

## Phase 1 — Vertical Slice (parallel, ~90 min)

Goal: by the end of this phase, a real translation request works end-to-end in a browser. Nothing fancy yet — one generation call, no repair, no voice, a small corpus.

### Engineer A (backend) — build the minimum real pipeline

1. `backend/src/llm/gemini.ts` — Gemini client wrapper. Use `@google/genai`, model `gemini-2.5-flash`. Build one helper, `generateStructured(schema, systemPrompt, userContent)`, that converts a Zod schema to JSON Schema (`z.toJSONSchema(schema, { target: 'draft-7' })`), passes it as `config.responseJsonSchema` with `responseMimeType: 'application/json'`, and re-validates the response against the same Zod schema before returning — never trust the model's schema adherence blindly.
   - **Set `thinkingConfig: { thinkingBudget: 0 }` from the start.** Gemini 2.5's default extended-thinking step adds several seconds of latency per call with no quality benefit on tasks this schema-constrained and example-grounded. This is a default worth getting right on the first call, not discovering after profiling a slow demo.
2. `backend/src/corpus/situations.ts` — the `SituationId → {relationship, stakes, tone, label}` tag map, using the five chips agreed in Phase 0.
3. `backend/src/corpus/phrase-bank.json` — seed with 4-6 entries per situation (16-24 total) to start; this grows in Phase 3. Each entry: `id`, `english_intent`, `relationship`, `stakes`, `textbook`, `paisa`, `nea`, optional `notes.register_warning`.
4. `backend/src/corpus/retrieval.ts` — `retrieveExamples(input, situationId, limit=6)`: filter the corpus by `relationship` tag, rank by token-overlap between `input` and each entry's `english_intent`, return the top `limit`. This is intentionally simple (no embeddings, no vector DB) — see `product-proposal.md` §6 for why that's the right call at this corpus size.
5. `backend/src/pipeline/intent.ts` — `extractIntent(input, situationId) → Intent`, one Gemini call, structured output matching the schema in `product-proposal.md` §5.
6. `backend/src/pipeline/generate.ts` — `generateTiers(input, intent, situationId, retrieved) → Generation`, one Gemini call producing all three tiers. The system prompt must state explicitly: don't force a regionalism that doesn't fit; ground Paisa/Nea vocabulary only in the retrieved examples; Nea is a distinct register, not "Paisa plus slang." (Full rules: `AGENTS.md` § Non-negotiable design constraints.)
7. `backend/src/pipeline/index.ts` — wire `extractIntent → retrieveExamples → generateTiers` into `runPipeline(input, situationId) → TranslateResponseBody`. Skip validation/repair for this phase — that's Phase 2.
8. `backend/src/routes/translate.ts` + `backend/src/index.ts` — Express app, CORS locked to `FRONTEND_ORIGIN`, `POST /api/translate` calling `runPipeline`, a `GET /health` for smoke-testing.

**Test with `curl`, not a browser** — you don't need Engineer B's UI to validate any of this:

```bash
curl -X POST http://localhost:3001/api/translate \
  -H "Content-Type: application/json" \
  -d '{"input":"turn the music down, this is like the third time","situationId":"casa"}'
```

### Engineer B (frontend) — build the full UI against mock data

1. `frontend/src/lib/types.ts` — the contract types from Phase 0.
2. `frontend/src/lib/api.ts` — `translate()`, `transcribe()`, `synthesize()` functions matching the contract, each a plain `fetch` against `VITE_API_BASE_URL`. Build these against the real contract even though the backend doesn't exist yet — they're just typed fetch wrappers.
3. `frontend/src/App.tsx` — the full app: landing screen, main input screen (textarea, mic button, situation chips, Traducir button), loading state, results screen (three tier cards, risky-usage banner on Nea, low-confidence banner). Build this against **hardcoded mock data matching `TranslateResponseBody`** — don't wait for Engineer A's endpoint to exist. Swap the mock for a real `translate()` call as the very last step of this phase.
4. Error handling from the start, not bolted on later: every API call site needs a try/catch that renders an inline error banner with the server's `message`, not a console-only failure.

**Test against your own mock**, then only switch to the real backend at the checkpoint below.

### Checkpoint 1 (together, ~15 min)

Point the frontend's `translate()` at the real backend (`VITE_API_BASE_URL=http://localhost:3001`, frontend on `5183`, backend `FRONTEND_ORIGIN=http://localhost:5183`). Run both dev servers. In an actual browser:

- [ ] Enter a phrase, pick a situation chip, hit Traducir
- [ ] Loading state shows, then three real (not mocked) tiers render
- [ ] Malformed/oversized input shows a clean error banner, not a crash
- [ ] `git merge` both branches into `main` — confirm there are zero conflicting files (if there are, something crossed the ownership boundary; fix the boundary, not just the conflict)

If this works, every subsequent phase is lower-risk — the hardest coupling point (the contract) is proven correct under a real network call.

---

## Phase 2 — Voice + Robustness (parallel, ~90 min)

Goal: full voice input/output, and generation that self-corrects instead of shipping a bad tier.

### Engineer A (backend) — validation, repair, voice endpoints, caching

1. `backend/src/pipeline/validate.ts`:
   - Deterministic checks (no LLM call, pure code): Paisa/Nea aren't near-duplicates (word-overlap threshold), every term in a tier's `usedLexicon` actually appears in its translation, a blocked-term list, a Nea slang-density cap.
   - One Gemini call producing a verdict per tier (`meaning_preserved`, `register_appropriate_for_context`, `sounds_constructed_not_conversational`, `issues`).
   - `repairTier(...)` — regenerate a single failing tier, grounded in the same retrieved examples plus the specific issues found. Instruct it explicitly to degrade to plain natural Spanish if it can't ground a real regionalism, rather than force one.
2. Update `pipeline/index.ts`: run validation after generation; for every tier that fails (deterministic or LLM check), repair it. **Run repairs concurrently** (`Promise.allSettled`, not a sequential loop) — a request needing all three tiers repaired shouldn't pay 3x the latency of one.
3. `backend/src/cache/index.ts` — in-memory `Map` keyed on `hash(input + situationId)` for translations, and `hash(text + voiceId)` for synthesized audio. No Redis, no DB — see `product-proposal.md` §10.
4. `backend/src/routes/transcribe.ts` — `multer` memory storage, forward the uploaded file to OpenAI's Whisper endpoint (`model: whisper-1`). Strip codec parameters from the incoming file's `Content-Type` before re-sending (a compound type like `audio/webm;codecs=opus` is a known trigger for non-transient 500s from some server-side multipart parsers) and retry once on a 5xx — transient failures happen and a single retry resolves most of them for free.
5. `backend/src/routes/tts.ts` — call ElevenLabs' text-to-speech endpoint, cache the resulting audio buffer, respond `audio/mpeg`.
6. `backend/src/logging.ts` — one structured JSON log line per translate request: `{intent, retrievedIds, deterministicIssues, validation, repairedTiers}`. This is your only observability layer at this scope, and it's enough — see `AGENTS.md` § Explicitly out of scope.

### Engineer B (frontend) — audio capture, playback, and real error states

1. Mic recording: `navigator.mediaDevices.getUserMedia({audio: true})` → `MediaRecorder` → collect chunks in `ondataavailable` → on stop, build a `Blob` and POST to `/api/transcribe` → drop the returned text into the input field. Handle the permission-denied case with a visible message, not a silent no-op.
2. Listen buttons: on click, POST to `/api/tts`, get back an `audio/mpeg` blob, play it via `new Audio(URL.createObjectURL(blob))`. Disable the button (don't hide it) while a request for that tier is in flight, so double-clicks don't fire duplicate requests.
3. Every new async path from this phase needs the same error-banner treatment as Phase 1's translate errors — don't let mic/TTS failures degrade to a worse UX than a missing feature would.

### Checkpoint 2 (together, ~15 min)

- [ ] Speak into the mic → transcript appears in the input → translate → three tiers render
- [ ] Tap Listen on each tier → audio plays
- [ ] Force a validation failure (an input likely to trigger a crude/forced Nea generation) and confirm in the backend log that `repairedTiers` fired and the rendered result is clean
- [ ] Kill the backend mid-session, confirm the frontend shows an error banner rather than hanging or crashing

---

## Phase 3 — Content, Eval & Polish (parallel, ~60 min)

Goal: the corpus and eval set are the actual product quality lever at this point — more so than any remaining code. Split effort accordingly.

### Engineer A (backend) — corpus depth and eval

1. Grow `phrase-bank.json` from the Phase 1 seed to ~10-12 entries per situation, covering a real range of everyday vocabulary (not just the phrases you tested with). Every Nea entry that could read as more aggressive/familiar than its situation warrants needs a `register_warning`.
2. Once each situation's pool exceeds `retrieveExamples`' `limit`, the ranking logic actually starts mattering — sanity-check that relevant entries are being retrieved for a range of phrasings, not just near-verbatim matches.
3. `backend/eval/cases.json` — write 15-20 cases spanning all five situations plus edge cases (very short input, ambiguous relationship, a phrase that has no natural regionalism at all). `backend/eval/run-eval.ts` runs the pipeline against every case and reports per-tier pass/fail against the same validator used in production.
4. Run the eval set, read every failure, and decide for each one: corpus gap, prompt issue, or genuinely fine (validator being too strict). Fix corpus gaps directly; flag prompt issues for a joint look rather than tuning prompts solo under time pressure.

### Engineer B (frontend) — polish and cross-checks

1. Responsive pass at common breakpoints — the results grid especially, since three cards side-by-side needs a real plan for narrow viewports.
2. Visual QA against the original design reference, if one exists — spacing, type scale, color usage.
3. A deliberate pass through every error path built in Phases 1-2 (network down, mic denied, empty input, 500 from each endpoint) confirming each renders a real message, not a blank state.
4. Basic keyboard/accessibility check: can you complete a full translate flow without a mouse.

### Checkpoint 3 — Demo Readiness (together, ~30 min)

- [ ] Run `backend/eval/run-eval.ts` together, review the summary — no tier failing for an obviously fixable reason
- [ ] Full run-through: landing → type or speak an input → pick each of the five situations at least once across a few runs → results → Listen on each tier → confirm nothing regressed from Checkpoint 2
- [ ] `git log` sanity check — no committed secrets, no leftover debug logging left at a noisy level
- [ ] Confirm `.env.example` in both directories lists every variable actually required, with no real keys committed anywhere in history
- [ ] Pick 2-3 rehearsed demo phrases per situation you've verified produce clean, non-caricatured output — don't rely entirely on live improvisation for a demo

---

## Risk register

Things worth deciding on purpose rather than discovering under time pressure:

| Risk | Mitigation |
|---|---|
| Frontend dev server starts on the wrong port, backend rejects every request via CORS with no useful error | Pin the port in `vite.config.ts` (Phase 0) — don't rely on remembering a `--port` flag |
| Gemini's default thinking step makes every request feel sluggish in a live demo | Set `thinkingBudget: 0` from the first call (Phase 1), not after profiling a slow demo |
| A validated-but-crude Nea generation ships because repair only fires on the first pass | Repair prompt must explicitly permit degrading to plain Spanish rather than retrying the same risky phrasing |
| Corpus grows but `retrieveExamples`' `limit` doesn't, so new entries are never actually retrieved | Revisit the limit any time the per-situation pool size changes meaningfully (Phase 3 note above) |
| Both engineers end up editing `backend/src/types.ts` or `frontend/src/lib/types.ts` mid-phase because the contract needed a late change | Treat any contract change as a stop-the-line, both-people-present decision (Ground rule 1) — never a solo edit |
