# ARCHITECTURE101.md — Habla Real, explained for future me

This file is my mental model of the project. It's written so that if I come back after months away, I can re-orient myself without re-reading every file. Whenever the architecture changes in a meaningful way (new endpoint, new external service, new data flow, new deployment target), **update this file as part of that change**, not as an afterthought later.

Some vocabulary used throughout this file is defined the first time it's used, in **bold**, since I'm learning to code alongside building this.

---

## 1. What this project is, in one sentence

Habla Real takes an English phrase + a situation (e.g. "talking to a friend"), and returns three Colombian Spanish translations at different levels of slang/formality — **Textbook**, **Paisa**, and **Nea** — with audio and an explanation of when each is appropriate.

---

## 2. The two-app shape

This repo is **one Git repository containing two separate applications** that talk to each other over the network:

```
/frontend   →  what the user sees and clicks in the browser
/backend    →  the "brain" — does the actual translation work
```

- The **frontend** is a **client**: code that runs on the user's device (inside their browser), not on a server we control. It's built with **React** (a **framework** — a pre-built set of tools and conventions for building user interfaces, so I don't reinvent things like "how do I update the screen when data changes") and **Vite** (the tool that runs the frontend during development and bundles it into fast-loading files for production — this bundling step is called a **build step**).
- The **backend** is a **server**: code that runs on a machine we control (in production: Render or Vercel), always on, waiting for requests. It's built with **Express**, a minimal framework for handling HTTP requests in Node.js.

**Why split into two apps instead of one?** Vite (the frontend tool) doesn't run server-side code — it only serves static files to the browser. All the real work (calling AI models, holding API keys, running the translation pipeline) has to happen somewhere those secret keys are safe from the browser, i.e. on a server. So the backend exists specifically to own that logic and those keys. The README calls this out directly: the frontend "should never call Whisper/ElevenLabs/the LLM directly (keys must not reach the client)."

The two apps only ever talk to each other over plain HTTP requests — the frontend calls URLs like `/api/translate` and waits for a JSON response. See §7 for why this is a plain request/response setup rather than something event-driven.

---

## 3. Folder structure

```
/frontend
  /src
    /components   — Situation chips, register (tier) cards, mic button, landing page
    /lib          — api.ts (talks to backend), types.ts (shared data shapes), situations.ts
    App.tsx       — the single top-level component that owns all app state
  vite.config.ts  — dev server config, including the /api proxy (see §8)

/backend
  /src
    /routes       — translate.ts, transcribe.ts, tts.ts — one file per HTTP endpoint
    /pipeline     — intent extraction, retrieval, generation, validation/repair (the "brain")
    /corpus       — phrase-bank.json (curated slang examples) + retrieval helpers
    /cache        — in-memory translation + audio cache (see §6)
    /llm          — Gemini client wrapper
  /eval           — scripted tests that check translation quality, not just "does it compile"
```

A **component** (React term) is a reusable, self-contained chunk of UI — e.g. `MicButton.tsx` is just the microphone button and everything about how it behaves. A **prop** is a value passed into a component from its parent, the same way an argument is passed into a function. **State** is data a component remembers between renders and that, when changed, causes the screen to redraw — `App.tsx` holds almost all of it (`input`, `results`, `isRecording`, etc.) via React's `useState`. A **hook** is a special React function (always starting with `use`) that lets a component tap into React features like state or side effects — `useState`, `useEffect`, and `useRef` are all hooks used in `App.tsx`.

---

## 4. How data flows through the app (the actual pipeline)

This is the sequence for a single translation request, end to end:

```
1. User speaks or types an English phrase, picks a "situation" chip
        ↓
2. (voice only) Browser records audio → POST /api/transcribe → OpenAI Whisper → text
        ↓
3. POST /api/translate  { input, situationId }
        ↓
4. Backend: retrieve relevant example phrases from the curated corpus (phrase-bank.json)
        ↓
5. Backend: ONE structured Gemini call — extract intent (relationship/stakes/tone)
   AND generate all three tiers (Textbook/Paisa/Nea) together, grounded in the retrieved examples
        ↓
6. Backend: validate the output — deterministic rule checks + one targeted Gemini call
        ↓
7. If a tier fails validation, repair it once, or fall back to plain natural Spanish
        ↓
8. Response: three tier cards + a low-confidence flag → rendered in the frontend
        ↓
9. (on demand) User taps "Listen" → POST /api/tts → ElevenLabs → cached MP3 audio
```

Every one of those `POST` calls is a normal HTTP **request/response**: the frontend sends a request and *waits* for the backend to finish and reply, in the same conversation. Nothing happens in the background after the response comes back. This matters — see §7.

The actual pipeline orchestration lives in [`backend/src/pipeline/index.ts`](backend/src/pipeline/index.ts): it checks a cache, calls retrieval, calls the combined intent+generation step, calls the validator, logs the result, and caches the response.

---

## 5. Why the major technologies were chosen

| Choice | Why |
| --- | --- |
| **React + Vite** (frontend) | Fast dev experience, huge ecosystem, and the UI was originally designed in Claude Design, which outputs React-shaped markup. |
| **Express (Node.js)** (backend) | Minimal, well-understood way to expose a few HTTP **endpoints** (a URL path that does one specific job, like `/api/translate`) without extra framework overhead. |
| **Gemini (`gemini-2.5-flash`)** for intent + generation + validation | Supports **structured output** — you can force the model to return JSON that matches an exact shape, then check that shape with a validation library (**Zod**) before trusting it. This avoids fragile "parse the model's free-text response" code. |
| **OpenAI Whisper** for speech-to-text | Off-the-shelf, reliable transcription API — no need to run or train a speech model ourselves. |
| **ElevenLabs** for text-to-speech | High-quality voice synthesis, called only when the user actually taps "Listen" (not pre-generated for every response) to save cost. |
| **A tagged JSON file as the "corpus"** instead of a vector database | At the current scale (a few hundred curated phrase entries), filtering by tags (`relationship`, `stakes`) and ranking is fast enough without the operational overhead of a **vector DB** (a specialized database for "find me the most similar text" searches). `AGENTS.md` explicitly says: revisit past ~150–200 entries. |
| **In-memory `Map` for caching**, not Redis | Same reasoning — one process, hackathon scale, no need for a distributed cache shared across multiple servers yet. |
| **No user accounts / auth** | Out of scope for a hackathon build focused on translation quality, not a multi-user product. |

These aren't just "we didn't get to it yet" choices — `AGENTS.md` explicitly lists Vector DB, Redis, and user accounts as **out of scope, flag before adding**, precisely to stop future-me (or an AI agent) from adding infrastructure the project doesn't need yet.

---

## 6. How the important pieces interact

- **`frontend/src/lib/api.ts`** is the *only* place in the frontend that knows how to talk to the backend. Every component calls functions from here (`translateText`, `transcribeAudio`, `synthesizeTier`) instead of using `fetch` directly. This is a convention worth keeping: if the backend URL or request shape changes, there's one file to update.
- **`backend/src/app.ts`** wires up the three route files (`translate`, `transcribe`, `tts`) onto an Express app, plus a catch-all error handler that turns any thrown error into a JSON `{ error, message }` response instead of crashing the process.
- **The request/response TypeScript types are intentionally duplicated** between `backend/src/types.ts` and `frontend/src/lib/types.ts`, rather than shared from one file. `AGENTS.md` explains why: a shared package would be "one more file both sides need to touch," which re-adds the exact coordination problem that splitting frontend/backend into separate apps was meant to avoid. The tradeoff is that I have to remember to update both files by hand when the API contract changes.
- **Caching** (`backend/src/cache/index.ts`) sits in front of both the translation pipeline and the TTS call, keyed by a hash of the input. This means a repeated request (same phrase + situation) skips the expensive Gemini calls entirely, and repeated "Listen" taps skip re-generating audio from ElevenLabs.

---

## 7. Key design decision: no webhooks, no background jobs

Someone asked whether this project uses **webhooks**. Short answer: **no**, and that's a deliberate fit for this app's shape, not an oversight.

A **webhook** is when *an external service calls you back later*, on its own schedule, usually to report that something slow finished (e.g. Stripe telling your server "that payment succeeded," or GitHub telling your server "someone pushed a commit"). Your server exposes a URL, the other service remembers it, and pings it whenever the event happens — potentially seconds, minutes, or hours after the original action.

Habla Real doesn't need that pattern anywhere, because every external call it makes — Gemini, Whisper, ElevenLabs — is:

1. **Fast enough to wait for** (a few seconds, not minutes), and
2. **Initiated by our own backend**, which then just `await`s the response directly, in the same function call.

Look at [`backend/src/routes/tts.ts`](backend/src/routes/tts.ts) or [`backend/src/routes/transcribe.ts`](backend/src/routes/transcribe.ts): both do a plain `fetch(...)` to the external API and use `await` to pause until the response body comes back, then immediately hand that result to the user who's still sitting there with the request open. There's no step where ElevenLabs or Whisper independently decides to contact *our* server later — we always call *them*, and we always wait.

This is called **synchronous request/response**, and it's the simplest possible integration shape: one request in, one response out, nothing to track in between. Webhooks exist to solve a problem this app doesn't have — "the work takes too long for a user to wait on, so let me know when it's done instead." If translation generation ever became slow enough that users were sitting on a loading spinner for 30+ seconds, *that* would be the trigger to reconsider this (e.g. kick off a background job and either poll for its status or receive a webhook when it completes) — see the deeper explanation and a fuller comparison in `learning-points.md`.

---

## 8. Local dev quirk: the Vite proxy

`frontend/vite.config.ts` proxies any request to `/api/*` to `http://localhost:3001` (the backend). This is why `frontend/src/lib/api.ts` can call relative paths like `/api/translate` instead of a hardcoded backend URL — and why the app works the same whether it's opened via `localhost` or through a tunnel (e.g. `lhr.life`), without needing a second tunnel for the backend. In production, `VITE_API_BASE_URL` is set explicitly instead, because frontend and backend are deployed as two separate Vercel/Render projects on different URLs, so there's no dev server around to proxy anything.

---

## 9. Authentication

There is none. No login, no accounts, no sessions, no tokens for end users. The only "secrets" in the system are the three API keys (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `ELEVENLABS_API_KEY`), which live only in the backend's environment variables and are never sent to the browser.

---

## 10. Deployment

Two independent deployments, matching the two-app split:

- **Frontend** — static files built by `vite build`, deployed to Vercel (or any static host), with `VITE_API_BASE_URL` set at build time to point at the backend.
- **Backend** — either:
  - **Vercel** as a serverless function (`backend/api/index.ts` is the entrypoint), which has a short execution time limit — a real constraint here, since a translation request makes multiple sequential Gemini calls and can be slow enough to hit Vercel's ~10s Hobby-tier timeout; or
  - **Render** as a persistent Node process (`render.yaml` defines this), which has no such per-request timeout.

Full step-by-step deploy instructions are in `backend/DEPLOYMENT.md`.

---

## 11. Conventions worth remembering

- All LLM calls request **structured (JSON schema) output** and validate it with Zod. No code anywhere parses free-text model output — see `AGENTS.md` rule: "No free-text parsing of model responses anywhere in the pipeline."
- Prompt templates live in dedicated files under `backend/src/pipeline/`, not inlined into route handlers, because they get iterated on constantly during quality tuning.
- `backend/eval/` holds a scripted evaluation set (`npm run eval`, `npm run smoke`) — the intended way to check "did this change make translations better or worse," instead of relying on manual spot-checks.

---

## 12. Where to go for more detail

- `product-proposal.md` — full design rationale, including what's deliberately deferred (§11) and the post-hackathon roadmap (§14).
- `BUILD_PLAN.md` — the original team build plan, endpoint inventory, and file-ownership map.
- `AGENTS.md` — the enforceable rules for anyone (human or AI) changing pipeline logic.
- `backend/DEPLOYMENT.md` — deployment and production smoke-test steps.
