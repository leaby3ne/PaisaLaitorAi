# Habla Real

Colombian Spanish, the way people actually say it.

Translators give you correct Spanish. They don't tell you what a real person in Medellín would say — in this specific situation, to this specific person. Habla Real takes an English phrase, a situation, and returns three registers side by side: **Textbook**, **Paisa**, and **Nea**, each with an explanation of *why* a local would choose it, plus audio playback.

## How it works

```text
Text or voice input (Whisper STT)
        ↓
Situation chip (or free text → inferred)
        ↓
Intent + context extraction   — 1 structured LLM call
        ↓
Retrieval from curated phrase bank (tag filter → semantic rank)
        ↓
Single structured 3-tier generation call, grounded in retrieved examples
        ↓
Validator: deterministic checks + 1 targeted LLM check
        ↓
Repair failed tier, or degrade to plain natural Spanish
        ↓
Textbook / Paisa / Nea cards + warnings
        ↓
TTS on demand (ElevenLabs), cached
```

Full architecture and design rationale: see [`product-proposal.md`](./product-proposal.md). Building this from scratch with a team: see [`BUILD_PLAN.md`](./BUILD_PLAN.md) for the three-team parallel build plan, full feature list, endpoint inventory, file-purpose map, and Vercel deployment sequence.

Latest review of the codebase, with confirmed root causes and a prioritized action plan: [`docs/technical-report-2026-08-08.md`](./docs/technical-report-2026-08-08.md) ([versión en español](./docs/reporte-tecnico-2026-08-08.md)).

## Situation chips

| Chip | Covers |
| --- | --- |
| **Problemas en casa** | Neighbors, roommates, landlord, building drama |
| **Con un parcero** | Friends — plans, roasting, catching up |
| **Resolviendo vueltas** | Errands — tienda, delivery, market, moto |
| **Tirar los perros** | Flirting / dating |
| **Otros** | Anything else — free text, full intent extraction |

## Why three registers, not one translation

- **Textbook** — neutral, grammatically complete, courseware Spanish.
- **Paisa** — natural informal Medellín speech; fine among friends, colleagues, most strangers.
- **Nea / Street** — highly informal, identity-marked, socially risky with strangers or in formal settings. Always shown with a usage note — this is not "more slang," it's a different, more loaded register, and the app treats it that way rather than as a novelty.

## Stack

- **Frontend:** React + TypeScript + Vite, designed and built in Claude Design (`/frontend`)
- **Backend:** standalone Node/TypeScript API service — Express (`/backend`). Vite doesn't provide server routes, so the pipeline (intent extraction, retrieval, generation, validation, STT/TTS calls) runs here and is called over HTTP from the frontend.
- **Generation / intent extraction / validation:** Google Gemini (`gemini-2.5-flash` by default), via `@google/genai`, using structured JSON output validated against Zod schemas server-side
- **STT:** OpenAI Whisper API
- **TTS:** ElevenLabs, generated on demand, cached by `hash(text + voice_id)`
- **Corpus:** curated JSON phrase bank, tagged by situation/relationship/stakes — not a vector DB at this size
- **Cache:** single table or in-memory map keyed on `hash(input + situation + prompt_version)`
- **Deployment:** frontend and backend deployed as separate Vercel projects to keep releases and config independent

No accounts, review queue, Redis, or vector DB infra in this build — see `product-proposal.md` §11 for what's deliberately deferred and why.

## Deployment

The intended production setup is two Vercel projects:

- **Frontend Vercel project** rooted at `frontend`, with `VITE_API_BASE_URL` pointed at the backend deployment.
- **Backend Vercel project** rooted at `backend`, using a thin serverless entrypoint that imports the Express app and exposes `/health`, `/api/translate`, `/api/transcribe`, and `/api/tts`.

The detailed rollout order, ownership split, and smoke-test checklist live in `BUILD_PLAN.md`.
Backend-specific deployment and production smoke commands live in `backend/DEPLOYMENT.md`.

## Setup

Two apps, run separately (or via a root script that starts both).

```bash
git clone <repo>
cd habla-real

# backend
cd backend
npm install
cp .env.example .env        # add API keys — see below
npm run dev                 # starts the API service

# frontend (new terminal)
cd frontend
npm install
cp .env.example .env        # set VITE_API_BASE_URL to the backend's local URL
npm run dev                 # starts the Vite dev server
```

### Required environment variables

#### `backend/.env`

```env
GEMINI_API_KEY=          # intent extraction, generation, validation
GEMINI_MODEL=            # optional — defaults to gemini-2.5-flash
OPENAI_API_KEY=          # Whisper STT
ELEVENLABS_API_KEY=      # TTS
ELEVENLABS_VOICE_ID=     # optional: distinct voice per register if using multiple
```

#### `frontend/.env`

```env
VITE_API_BASE_URL=       # e.g. http://localhost:3001
```

## Project structure

```text
/frontend
  /src
    /components        Situation chips, register cards, mic input, Listen button
    /lib                API client, types shared with backend contract
  vite.config.ts

/backend
  /src
    /routes             translate, transcribe, tts endpoints
    /pipeline           intent extraction, retrieval, generation, validation, repair
    /corpus             phrase-bank.json + retrieval helpers
    /cache              translation + audio cache
    /llm                Gemini client wrapper + structured-output helper
  /eval
    cases.json          seed evaluation set — see product-proposal.md §12 for the 20-case target
    run-eval.ts          scripted eval runner
```

## Evaluation

Before polishing UI, run the eval set — this is the highest-leverage use of time:

```bash
cd backend
npm run eval
```

Checks meaning preservation, register separation (Paisa ≠ Nea+1 slang word), whether Nea reads as authentic vs. caricatured, and whether explanations match actual output. Ideally reviewed by a native Paisa speaker, not just automated checks.

### Vocabulary smoke test

A faster, more targeted companion to the eval set — 20 curated cases spanning all four situations, run against the real pipeline end-to-end (not just first-pass generation), asserting concrete expected outcomes instead of relying on the LLM's own self-assessment:

```bash
cd backend
npm run smoke
```

Two kinds of assertion, reported differently on purpose:

- **Structural** — deterministic code paths: the sensitive-term warning-length gate (`marica`/`perra` must carry a real, specific warning, not boilerplate) and the low-confidence flag on unambiguous `otros` input. A failure here is a real regression and fails the run (non-zero exit code).
- **Informational** — which specific slang word the model chose for a given phrase. Generation isn't deterministic, so a different-but-still-valid word is expected occasionally, not a bug — these are reported for a quick skim, never fail the run.

See `backend/eval/vocab-cases.json` to add more cases.

## Roadmap (post-hackathon)

Multi-candidate generation + scoring, contributor-flagged corpus growth, vector retrieval at scale, personalization/spaced repetition, additional regions (Rolo, Costeño). Full rationale in `product-proposal.md` §14.
